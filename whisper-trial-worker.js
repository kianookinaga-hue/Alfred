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
 const threshold=Math.max(.0015,peak*.12);
 let first=-1,last=-1;
 for(let i=0;i<levels.length;i++)if(levels[i]>=threshold){if(first<0)first=i;last=i;}
 return first<0?0:(last-first+1)*20;
}
function implausiblyLong(text,audio){
 const words=normal(text).split(/ +/).filter(Boolean).length;
 const ms=voicedSpanMs(audio);
 return ms>0&&ms<=1400&&words>=6&&words*1000>ms*6.5;
}
// Independent decoding is a correction aid, not a veto on conversation.
// Potentially actionable alternatives still require agreement before routing.
const actionCue=/\b(?:open|launch|run|execute|install|restart|shutdown|shut down|lock|disable|enable|activate|deactivate|wipe|remove|buy|book|submit|share|forward|upload|download|create|edit|reset|cancel|start|stop|pause|resume|continue|focus mode)\b/;
const directiveCue=/^(?:(?:hey |hi |hello )?alfred )?(?:(?:please|can you|could you|would you|will you) )?(?:open|launch|run|execute|install|restart|shutdown|shut down|lock|disable|enable|activate|deactivate|wipe|remove|buy|book|submit|share|forward|upload|download|create|edit|reset|cancel|start|stop|pause|resume|continue|focus mode)\b/;
const conversational=text=>!blank(text)&&!sensitive.test(normal(text))&&!actionCue.test(normal(text));
const plausible=(text,audio)=>!blank(text)&&!implausiblyLong(text,audio);
const wakeGreeting=text=>/^(?:alfred|(?:hey|hi|hello) alfred)$/.test(normal(text));
function needsReview(text){
 const q=normal(text);
 if(pause.test(q))return false;
 return !q||sensitive.test(q)||directiveCue.test(q)||/\b(?:computer|batcomputer|grip clock)\b|^alfred['’]s\b/.test(q);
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
 const constrained=(Number.isFinite(self.navigator?.deviceMemory)&&self.navigator.deviceMemory<=4)||/iPad|iPhone|iPod/.test(self.navigator?.userAgent||"")||(self.navigator?.platform==="MacIntel"&&self.navigator?.maxTouchPoints>1);
 if(moonshine&&!checker&&!constrained){
  preloadTimer=setTimeout(()=>{if(moonshine)void prepareChecker().catch(()=>{});},12000);
 }
}
function prepareChecker(){
 if(!checker)checker=loadCPU().catch(error=>{checker=null;throw error});
 return checker;
}
async function review(audio,first,options,{shortMismatch=false}={}){
 // A dangling command must never become an action. Leave the decoder free
 // for the completed phrase instead of verifying a fragment.
 if(/^(?:(?:hey )?alfred )?(?:please )?(?:remind me (?:to|in|at|about)|send (?:a )?message to|set (?:a |an )?(?:timer|alarm) for)$/.test(normal(first)))
  return {uncertain:true,incomplete:true};
 const primaryPlausible=!shortMismatch&&plausible(first,audio);
 try{
  const verify=await prepareChecker();
  const other=await verify(audio,options);
  const second=other?.text;
  const secondaryPlausible=plausible(second,audio);
  const agreed=primaryPlausible&&secondaryPlausible?reconcile(first,second):null;
  if(agreed)return {text:agreed};
  // If only one model has a plausible conversational result, use the
  // independently decoded words instead of demanding exact agreement.
  // Never recover an unconfirmed action from a failed or implausible decode.
  if(!primaryPlausible){
   if(secondaryPlausible&&conversational(second))return {text:second};
   if((!blank(first)&&!conversational(first))||(!blank(second)&&!conversational(second)))
    return {uncertain:true,reason:"command-disagreement"};
   // Silence or two unusable conversational results are normal in continuous
   // listening. Do not interrupt the conversation or emit an error banner.
   return {text:""};
  }
  if(conversational(first)){
   // A short address can be decoded as a possessive or a different name.
   // Prefer the independently heard name only for an actual short greeting.
   if(secondaryPlausible&&wakeGreeting(second)&&voicedSpanMs(audio)<=1400&&
      /^(?:hey|hi|hello|alfred)\b/.test(normal(first)))return {text:second};
   return {text:first};
  }
  return {uncertain:true,reason:"command-disagreement"};
 }catch{
  // A missing checker must not prevent ordinary conversation.
  if(primaryPlausible&&conversational(first))return {text:first};
  if(blank(first)||conversational(first))return {text:""};
  return {uncertain:true,reason:"checker-unavailable"};
 }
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
   const result=await model(audio,{do_sample:false,max_new_tokens:Math.max(16,Math.ceil(audio.length/16000*10))});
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
  if(!Number.isFinite(peak)||peak<.002||voicedSpanMs(data.audio)===0){
   self.postMessage({type:"result",text:""});return;
  }
  const gain=Math.min(peak<.03?8:3,0.8/peak);
  const audio=gain>1?Float32Array.from(data.audio,x=>x*gain):data.audio;
  clearTimeout(preloadTimer);
  const result=await decode(audio);
  scheduleChecker();
  if(result.uncertain){self.postMessage({type:"uncertain",incomplete:!!result.incomplete,reason:result.reason});return;}
  if(typeof result.text!=="string")throw Error("Invalid transcript");
  if(blank(result.text)){self.postMessage({type:"result",text:""});return;}
  self.postMessage({type:"result",text:result.text.trim(),elapsed:performance.now()-start});
 }
 }catch(e){self.postMessage({type:"error",message:String(e.message||e)});}
};
