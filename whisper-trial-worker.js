// The only network activity is fetching public model/runtime files. PCM stays in this worker.
let parakeet=false,model,loadCPU,accelerated=false,moonshine=false,activeQuality="tiny";
async function initRecognizer(pipeline,quality,progress_callback,gpu){
 const create=options=>pipeline("automatic-speech-recognition",quality==="base"?"Xenova/whisper-base.en":"Xenova/whisper-tiny.en",{...options,progress_callback});
 loadCPU=()=>create({device:"wasm",dtype:"q8"});
 accelerated=false;
 moonshine=false;
 parakeet=quality==="parakeet";
 activeQuality=quality==="base"?"base":"tiny";
 if(parakeet){
  model=await (await import("./parakeet.mjs")).loadParakeet();
  activeQuality="parakeet";
  return;
 }
 if(quality==="moonshine"){
  try{
   model=await pipeline("automatic-speech-recognition","onnx-community/moonshine-tiny-ONNX",
    {device:"wasm",dtype:"q8",progress_callback});
   moonshine=true;activeQuality="moonshine";
   return;
  }catch{} // Use the existing local English model if the fast model is unavailable.
 }
 if(quality==="gpu"&&gpu){
  try{
   const adapter=await gpu.requestAdapter();
   if(adapter&&!adapter.isFallbackAdapter&&adapter.features.has("shader-f16")){
    model=await create({device:"webgpu",dtype:"fp16"});
    accelerated=true;activeQuality="gpu";
    return;
   }
  }catch{} // Unsupported adapter, runtime or model. Keep recognition on device.
 }
 model=await loadCPU();
}
// Whisper English vocabulary shared by the two pinned English models.
// Only break a close acoustic tie in a direct "Check the ..." request.
// Keep quoted text, notes, messages and unrelated requests untouched.
function projectVocabulary(ids,scores){
 const row=ids[0], v=scores.data;
 if(ids.length!==1||v.length!==51864||Number(row[0])!==50257||
    Number(row[1])!==50362||Number(row[2])!==6822||Number(row[3])!==262)return scores;
 // Leading-space Bet / Bat and spaced / joined computer.
 if(row.length===4&&v[5147]>v[6577]&&v[5147]-v[6577]<1.4){
  let best=-Infinity;
  for(const x of v)if(x>best)best=x;
  if(v[5147]===best)v[6577]=best+0.01;
 }
 if(row.length===5&&Number(row[4])===6577&&v[3644]-v[33215]<3&&v[3644]>v[33215]){
  let best=-Infinity;
  for(const x of v)if(x>best)best=x;
  if(v[3644]===best)v[33215]=best+0.01;
 }
 return scores;
}
// Keep conversational speed for clear, low-risk speech. Re-decode ambiguous
// controls, project references and potentially consequential instructions.
const blank=s=>typeof s!=="string"||!s.trim()||/^\[\s*(?:BLANK_AUDIO|SILENCE|NO_SPEECH)\s*\]?$/i.test(s.trim());
const normal=s=>s.toLowerCase().replace(/[^a-z0-9'’]+/g,' ').trim();
const sensitive=/\b(?:remind|reminder|schedule|alarm|timer|send|message|call|delete|erase|forget|save|note|record|cancel|purchase|order|pay|transfer|deploy|unlock|approve|change|move|update|email|post|publish|set|turn on|turn off)\b/;
const pause=/^(?:(?:hey )?alfred )?(?:stop|stop talking|wait|hold on|be quiet|stay quiet)$/;
function voicedSpanMs(audio){
 const window=320,levels=[];
 let peak=0;
 for(let i=0;i<audio.length;i+=window){
  let energy=0;const end=Math.min(i+window,audio.length);
  for(let j=i;j<end;j++)energy+=audio[j]*audio[j];
  const rms=Math.sqrt(energy/(end-i));levels.push(rms);peak=Math.max(peak,rms);
 }
 const threshold=Math.max(.003,peak*.12);
 let first=-1,last=-1;
 for(let i=0;i<levels.length;i++)if(levels[i]>=threshold){if(first<0)first=i;last=i;}
 return first<0?0:(last-first+1)*20;
}
function implausiblyLong(text,audio){
 const words=normal(text).split(/ +/).filter(Boolean).length;
 const ms=voicedSpanMs(audio);
 return ms>0&&ms<=1400&&words>=5&&words*1000>ms*6;
}
const verifiedGreeting=text=>/^(?:alfred|(?:hey |hello |hi )alfred|alfred (?:are you (?:still )?there|can you hear me)|are you (?:still )?there|can you hear me|hello|hi|hey|how are you|good morning|good evening|thank you|thanks|thank you very much)$/.test(normal(text));
function needsReview(text){
 const q=normal(text);
 if(pause.test(q))return false;
 return !q||sensitive.test(q)||/\b(?:computer|batcomputer|talking|talk|grip clock)\b|^alfred['’]s\b/.test(q);
}
// Compare only the relative duration. Keep names and message numbers literal.
const durationWords='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
function durationForm(text){
 return text.replace(/^(remind me (?:in|every) )([a-z]+)(?= (?:second|minute|hour|day)s? (?:to|about|that) \S)/,
  (match,prefix,word)=>{
   const n=durationWords.indexOf(word);
   return n>0?prefix+n:match;
  });
}
function reconcile(first,second){
 const a=normal(first),b=normal(second);
 if(!b)return null;
 const comparable=s=>s.trim().toLowerCase().replace(/[.?!]$/,'').replace(/\s+/g,' ');
 if(comparable(first)===comparable(second))return first;
 // Limit number equivalence to the time field, never names or dictated content.
 const timeForm=s=>comparable(s).replace(/^remind me to-morrow /,'remind me tomorrow ')
   .replace(/^(remind me (?:today |tomorrow )?at )(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/,
     (_,prefix,h)=>prefix+('zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(h)));
 if(a.startsWith('remind me ')&&durationForm(comparable(first))===durationForm(comparable(second)))return first;
 if(a.startsWith('remind me ')&&timeForm(first)===timeForm(second))return second;
 // Pausing playback is reversible. Never infer an external action on disagreement.
 if(pause.test(b)&&/^alfred\b/.test(a))return second;
 if(sensitive.test(a)||sensitive.test(b))return null;
 if(/^(?:alfred )?check (?:the )?bat ?computer$/.test(b)&&
    /^(?:alfred )?(?:check|shack) (?:the )?(?:bat|bad|bed|bet|back) ?computer$/.test(a))return second;
 if(/^how (?:can|do) i (?:fix|improve) your transcription$/.test(b)&&
    /^how (?:can|do) i (?:fix|improve) (?:you|your) /.test(a))return second;
 return null;
}
let checker,preloadTimer;
function scheduleChecker(){
 clearTimeout(preloadTimer);
 const constrained=Number.isFinite(self.navigator?.deviceMemory)&&self.navigator.deviceMemory<=4;
 if(moonshine&&!checker&&!constrained){
  preloadTimer=setTimeout(()=>{if(moonshine)void prepareChecker().catch(()=>{});},12000);
 }
}
function prepareChecker(){
 if(!checker)checker=loadCPU().catch(error=>{checker=null;throw error});
 return checker;
}
async function review(audio,first,options,{shortMismatch=false}={}){
 try{
  const verify=await prepareChecker();
  const other=await verify(audio,options);
  // If the fast model heard nothing, a second local decoder can recover
  // ordinary conversation, but never a possible command or sensitive text.
  if(blank(first)){
   if(blank(other?.text))return {text:""};
   if(!verifiedGreeting(other.text)||needsReview(other.text))return {uncertain:true};
   return {text:other.text};
  }
  // A very short utterance producing a much longer unrelated sentence
  // needs an independent acoustic check. Recover an exact greeting only
  // if the second decoder independently recognizes it; no text substitution.
  if(shortMismatch){
   // Agreement on an acoustically implausible sentence is not evidence of a
   // reliable transcript. A second, independently decoded safe greeting may
   // recover the wake phrase; otherwise ask the speaker to repeat.
   if(!sensitive.test(normal(first))&&!blank(other?.text)&&
      verifiedGreeting(other.text)&&!implausiblyLong(other.text,audio)&&!needsReview(other.text))
    return {text:other.text};
   return {uncertain:true};
  }
  const text=!blank(other?.text)&&reconcile(first,other.text);
  return text?{text}:{uncertain:true};
 }catch{return {uncertain:true,reason:"checker-unavailable"};}
}
async function decode(audio){
 const options={return_timestamps:false,do_sample:false,logits_processor:[projectVocabulary]};
 try{
  if(parakeet){
   const result=await model(audio);
   if(blank(result?.text))return review(audio,"",options);
   const shortMismatch=implausiblyLong(result.text,audio);
   return blank(result.text)||needsReview(result.text)||shortMismatch?review(audio,result.text,options,{shortMismatch}):result;
  }
  if(moonshine){
   // Moonshine accepts variable-length speech and has its own vocabulary.
   const result=await model(audio,{do_sample:false,max_new_tokens:Math.max(64,Math.ceil(audio.length/16000*10))});
   if(typeof result?.text!=="string")throw Error("Missing local transcript");
   const shortMismatch=implausiblyLong(result.text,audio);
   return blank(result.text)||needsReview(result.text)||shortMismatch?review(audio,result.text,options,{shortMismatch}):result;
  }
  return await model(audio,options);
 }
 catch(error){
  if(!accelerated&&!moonshine)throw error;
  moonshine=false;
  accelerated=false;
  try{await model.dispose?.();}catch{}
  model=await prepareChecker();activeQuality="tiny";
  self.postMessage({type:"mode",quality:activeQuality});
  return model(audio,options);
 }
}
self.onmessage=async({data})=>{
 try{
 if(data.type==="load"){
  const {pipeline,env}=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
  env.allowLocalModels=false;env.useBrowserCache=true;
  env.backends.onnx.wasm.numThreads=self.crossOriginIsolated&&self.navigator?.hardwareConcurrency>=4?2:1;
  const progress_callback=p=>self.postMessage({type:"progress",status:p.status,progress:p.progress});
  await initRecognizer(pipeline,data.quality,progress_callback,self.navigator?.gpu);
  // Initialise the fast decoder on local silence, outside the first spoken turn.
  // Never route, review or publish a warm-up transcript.
  if(moonshine){
   try{await model(new Float32Array(8000),{do_sample:false,max_new_tokens:2});}catch{}
  }
  self.postMessage({type:"ready",accelerated,quality:activeQuality});
  scheduleChecker();
 }else if(data.type==="transcribe"){
  if(!model||!(data.audio instanceof Float32Array)||data.audio.length>320000)throw Error("Model not ready or invalid sample");
  const start=performance.now();
  // Normalize quiet speech conservatively without clipping or amplifying silence.
  let peak=0;for(const x of data.audio)peak=Math.max(peak,Math.abs(x));
  if(!Number.isFinite(peak)||peak<.003||voicedSpanMs(data.audio)===0){
   self.postMessage({type:"uncertain"});return;
  }
  const gain=peak>0.015?Math.min(3,0.8/peak):1;
  const audio=gain>1?Float32Array.from(data.audio,x=>x*gain):data.audio;
  clearTimeout(preloadTimer);
  const result=await decode(audio);
  scheduleChecker();
  if(result.uncertain){self.postMessage({type:"uncertain",reason:result.reason});return;}
  if(typeof result.text!=="string")throw Error("Invalid transcript");
  if(blank(result.text)){self.postMessage({type:"uncertain"});return;}
  self.postMessage({type:"result",text:result.text.trim(),elapsed:performance.now()-start});
 }
 }catch(e){self.postMessage({type:"error",message:String(e.message||e)});}
};
