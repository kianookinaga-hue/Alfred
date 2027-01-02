// Only complete, non-actionable phrases may bypass reasoning. Never match
// a prefix of a longer request, especially a reminder or cancellation.
(function(root){
 // Treat stored clips strictly as data. Fresh synthesis works without this cache.
 if(root.document)fetch("/voice-05d5-samples.json",{credentials:"same-origin",cache:"no-store"})
  .then(r=>r.ok?r.json():null).then(data=>{if(data){root.AlfredSamples=data;const warm=()=>{for(const line of [lines.here,lines.thanks,lines.back,lines.done])prepared(line,null);};if(typeof root.requestIdleCallback==="function")root.requestIdleCallback(warm,{timeout:1500});else root.setTimeout?.(warm,0);}}).catch(()=>{});
 const lines={
  here:"I'm here, sir. What's on your mind?",
  thanks:"You're very welcome, sir.",
  space:"Of course. I'll give you some space.",
  garage:"Still thinking about the Batcomputer, sir? We could pick up where we left off.",
  voice:"How did the voice sound to you, sir? I'm curious what you would change.",
  plan:"You mentioned a project earlier. Would it help to work through the next step together?",
  back:"Welcome back, sir. Shall we pick up where we left off?",
  done:"Nicely done, sir."
 };
 function intent(text){
  const normalized=text.trim().toLowerCase().replace(/’/g,"'").replace(/[.!?,]+$/,"").trim();
  // A lone address must be answered locally in the preserved voice, rather
  // than sending a full reasoning request for the assistant's own name.
  if(/^(?:(?:hey|hi|hello)[, ]+)?alfred$/.test(normalized))return "here";
  const s=normalized.replace(/^(?:(?:hey|hi|hello)[, ]+)?alfred[, ]+/,"").replace(/[, ]+alfred$/,"").trim();
  if(/^(?:are you (?:still )?there|you there|can you hear me|are you listening|hello|hey|hi)$/.test(s))return "here";
  if(/^(?:thanks|thank you|thanks a lot|thank you very much|cheers)$/.test(s))return "thanks";
  if(/^(?:i need some space|give me some space|i'm busy|not now|leave me alone)$/.test(s))return "space";
  if(/^(?:i'm back|we can talk now|i'm free now)$/.test(s))return "back";
  if(/^(?:i finished it|i've finished it|all done|i fixed it|i solved it)$/.test(s))return "done";
  return null;
 }
 const keyFor=text=>Object.keys(lines).find(k=>lines[k]===text.replace("I am curious","I'm curious"));
 const cached=new Map();
 function prepared(text,approval){
  if(approval)return null;
  const key=keyFor(text);
  const data=key&&root.AlfredSamples?.[key];
  if(typeof data!=="string"||data.length>600000||data.length<6400)return null;
  const prior=cached.get(key);if(prior?.data===data)return prior.pcm;
  if(data.length%4!==0||!/^[a-zA-Z0-9+/]+=*$/.test(data))return null;
  const remember=pcm=>{cached.set(key,{data,pcm});while(cached.size>4)cached.delete(cached.keys().next().value);return pcm;};
  // Decode the little-endian PCM directly without two temporary sample arrays.
  const raw=atob(data);
  if(raw.length%2)return null;
  const pcm=new Float32Array(raw.length/2);
  for(let i=0;i<pcm.length;i++){
   const word=raw.charCodeAt(2*i)|(raw.charCodeAt(2*i+1)<<8);
   pcm[i]=((word<<16)>>16)/32768;
  }
  // Only trim long quiet prefixes on the approved 24 kHz recordings.
  // Keep 100 ms before the first active window to protect soft consonants.
  const block=480;
  for(let start=0;start+block<=Math.min(pcm.length,24000);start+=block){
   let energy=0;
   for(let i=start;i<start+block;i++)energy+=pcm[i]*pcm[i];
   if(energy>=block*0.002**2)return remember(start>=7200?pcm.subarray(start-2400):pcm);
  }
  return remember(pcm);
 }
 function fastTurn(text){
  if(/[,;:…–—-]$/.test(text.trim()))return false;
  const key=intent(text);
  return key==="here"||key==="thanks";
 }
 root.AlfredSignature={fastTurn,lines:Object.freeze(lines),intent,prepared};
})(globalThis);
