// Only complete, non-actionable phrases may bypass reasoning. Never match
// a prefix of a longer request, especially a reminder or cancellation.
(function(root){
 // Treat stored clips strictly as data. Fresh synthesis works without this cache.
 if(root.document)fetch("/voice-05d5-samples.json",{credentials:"same-origin",cache:"no-store"})
  .then(r=>r.ok?r.json():null).then(data=>{if(data)root.AlfredSamples=data}).catch(()=>{});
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
  const s=text.trim().toLowerCase().replace(/’/g,"'").replace(/[.!?,]+$/,"").replace(/^(?:hey )?alfred[, ]+/,"").replace(/[, ]+alfred$/,"").trim();
  if(/^(?:are you (?:still )?there|you there|can you hear me|hello|hey|hi)$/.test(s))return "here";
  if(/^(?:thanks|thank you|thanks a lot|thank you very much|cheers)$/.test(s))return "thanks";
  if(/^(?:i need some space|give me some space|i'm busy|not now|leave me alone)$/.test(s))return "space";
  if(/^(?:i'm back|we can talk now|i'm free now)$/.test(s))return "back";
  if(/^(?:i finished it|i've finished it|all done|i fixed it|i solved it)$/.test(s))return "done";
  return null;
 }
 // Prefer original fast acknowledgements when fresh. Alternatives are original
 // text and may be rendered by the existing voice model, never by reusing a
 // clip whose exact text differs. No extra provider call to select wording.
 const alternatives={
  here:["I'm here.","Right here. Go ahead."],
  thanks:["My pleasure.","You're welcome."],
  back:["Welcome back.","Good to have you back. Ready when you are."],
  done:["Well done.","Good work."],
  space:["Understood. I'll give you some space."]
 };
 function replyFor(key,history=[]){
  if(!Object.hasOwn(lines,key))return null;
  const recent=(Array.isArray(history)?history.slice(-12):[]).filter(t=>t&&typeof t.content==="string");
  const previous=recent.filter(t=>t.role==="assistant").slice(-3).map(t=>t.content.trim());
  const preference=recent.findLast(t=>t.role==="user"&&/^(?:(?:hey )?alfred[, ]+)?(?:(?:please )?(?:don't|do not|stop) (?:call(?:ing)?|address(?:ing)?) me (?:as )?sir|(?:please )?(?:you can |you may |do )?call me sir)[.!? ]*$/i.test(t.content.trim().replace(/’/g,"'")));
  const noSir=preference&&/\b(?:don't|do not|stop)\b/i.test(preference.content.replace(/’/g,"'"));
  const usedSir=previous.some(t=>/\bsir\b/i.test(t));
  if(!alternatives[key]||(!previous.includes(lines[key])&&(!(usedSir||noSir)||! /\bsir\b/i.test(lines[key]))))return lines[key];
  return alternatives[key].find(t=>!previous.includes(t))||alternatives[key][0];
 }
 const keyFor=text=>Object.keys(lines).find(k=>lines[k]===text.replace("I am curious","I'm curious"));
 function prepared(text,approval){
  if(approval)return null;
  const key=keyFor(text);
  const data=key&&root.AlfredSamples?.[key];
  if(typeof data!=="string"||data.length>600000||data.length<6400||!/^[a-zA-Z0-9+/]+=*$/.test(data))return null;
  if(data.length%4!==0)return null;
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
   if(energy>=block*0.002**2)return start>=7200?pcm.subarray(start-2400):pcm;
  }
  return pcm;
 }
 function fastTurn(text){
  if(/[,;:…–—-]$/.test(text.trim()))return false;
  const key=intent(text);
  return key==="here"||key==="thanks";
 }
 root.AlfredSignature={fastTurn,lines:Object.freeze(lines),intent,prepared,replyFor};
})(globalThis);
