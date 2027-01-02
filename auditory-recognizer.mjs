// Local model adapter. Only local audio is passed to the recognition worker.
// Recover from worker/model failures without relaxing uncertain-speech or
// owner-verification gates. Explicit close is terminal for this session.
export function createLocalRecognizer({quality="tiny",onStatus=()=>{},makeWorker=()=>new Worker("./whisper-trial-worker.js?v=hearing-flow5",{type:"module"}),loadTimeout=180000,recognitionTimeout=45000}={}){
 const choices=quality==="parakeet"?["parakeet","moonshine","tiny"]:
  ["moonshine","gpu","base"].includes(quality)?[quality,"tiny"]:["tiny"];
 let selected=0,worker=null,pending=null,ready=false,loading=null,closed=false;
 let actual=choices[0],terminal=null;
 const fatal=e=>/out of memory|no available backend|memory access out of bounds|allocation failed/i.test(e?.message||"");
 function fail(e){terminal=Object.assign(e||new Error("Local speech model unavailable"),{terminal:true});resetWorker(terminal);return terminal;}
 const closedError=()=>new Error("Local recognizer closed");
 function report(state,quality=actual){onStatus(state,quality);}
 function resetWorker(reason){
  const old=worker;worker=null;ready=false;
  try{old?.terminate();}catch{}
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(reason);}
 }
 function close(reason=closedError()){
  if(closed)return;
  closed=true;resetWorker(reason);
 }
 function request(type,audio,timeout){
  if(closed)return Promise.reject(closedError());
  if(!worker)return Promise.reject(new Error("Local recognition worker unavailable"));
  if(pending)return Promise.reject(new Error("Local recognizer busy"));
  return new Promise((resolve,reject)=>{
   pending={type,resolve,reject,timer:setTimeout(()=>resetWorker(new Error("Local recognition timed out")),timeout)};
   try{
    if(audio){const transferable=audio.slice();worker.postMessage({type,audio:transferable},[transferable.buffer]);}
    else worker.postMessage({type,quality:choices[selected]});
   }catch(e){resetWorker(e);}
  });
 }
 function attach(current){
  current.onerror=()=>{if(worker===current)resetWorker(new Error("Local recognition worker failed"));};
  current.onmessageerror=()=>{if(worker===current)resetWorker(new Error("Local recognition message failed"));};
  current.onmessage=({data})=>{
   if(worker!==current||closed||!data)return;
   if(data.type==="mode"&&typeof data.quality==="string"){actual=data.quality;report("ready");return;}
   if(!pending)return;
   if(data.type==="error"){resetWorker(new Error(data.message||"Local speech model failed"));return;}
   const p=pending;
   if(p.type==="transcribe"&&data.type==="uncertain"){
    pending=null;clearTimeout(p.timer);
    p.reject(Object.assign(new Error(data.reason==="checker-unavailable"?
      "Instruction could not be checked. Please repeat it":"Instruction unclear. Please repeat it"),{uncertain:true,incomplete:data.incomplete===true,reason:data.reason||"command-disagreement"}));
    return;
   }
   if(p.type==="load"&&data.type==="ready"){
    pending=null;clearTimeout(p.timer);ready=true;
    actual=typeof data.quality==="string"?data.quality:choices[selected];p.resolve();return;
   }
   if(p.type==="transcribe"&&data.type==="result"){
    pending=null;clearTimeout(p.timer);
    if(typeof data.text==="string")p.resolve(data.text.trim());
    else p.reject(new Error("Invalid transcript"));
   }
  };
 }
 function load(){
  if(terminal)return Promise.reject(terminal);
  if(closed)return Promise.reject(closedError());
  if(ready&&worker)return Promise.resolve();
  if(loading)return loading;
  const promise=(async()=>{
   let error;
   while(!closed){
    actual=choices[selected];report("loading");
    try{
     worker=makeWorker();const current=worker;attach(current);
     await request("load",null,loadTimeout);
     if(closed||worker!==current||!ready)throw closedError();
     report("ready");return;
    }catch(e){
     error=e;resetWorker(e);
     if(closed)throw closedError();
     if(fatal(e)||selected+1>=choices.length)break;
     selected++;report("recovering",choices[selected]);
    }
   }
   if(closed)throw closedError();
   report("failed");throw fail(error);
  })();
  loading=promise;
  promise.finally(()=>{if(loading===promise)loading=null;}).catch(()=>{});
  return promise;
 }
 return {load,close,async recognize(audio){
  if(closed)throw closedError();
  if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw new Error("Expected 16 kHz mono PCM");
  await load();
  if(closed)throw closedError();
  try{return await request("transcribe",audio,recognitionTimeout);}catch(error){
   if(closed||error.uncertain||worker)throw error;
   if(fatal(error)){report("failed");throw fail(error);}
   // Recover the same retained local utterance once. Never resubmit uncertain
   // words, never use a hosted STT service, never restart a closed session.
   if(selected+1<choices.length)selected++;
   report("recovering",choices[selected]);
   await load();
   if(closed)throw closedError();
   return request("transcribe",audio,recognitionTimeout).catch(e=>{if(!e.uncertain&&!closed&&!worker){report("failed");throw fail(e);}throw e});
  }
 }};
}
