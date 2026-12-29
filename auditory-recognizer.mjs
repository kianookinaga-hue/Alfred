// Local model adapter for createAuditoryCore; no remote speech API.
export function createLocalRecognizer({quality="tiny",onStatus=()=>{},makeWorker=()=>new Worker("./whisper-trial-worker.js",{type:"module"}),loadTimeout=180000,recognitionTimeout=45000}={}){
 let worker=null, pending=null, ready=false, loading=null, generation=0;
 function close(reason=new Error("Local recognizer closed")){
  generation++;
  const old=worker;worker=null;ready=false;loading=null;
  old?.terminate();
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(reason);}
 }
 function request(type,audio,timeout){
  if(pending)return Promise.reject(new Error("Local recognizer busy"));
  return new Promise((resolve,reject)=>{
   pending={resolve,reject,timer:setTimeout(()=>close(new Error("Local recognition timed out")),timeout)};
   try{if(audio){const transferable=audio.slice();worker.postMessage({type,audio:transferable},[transferable.buffer]);}else worker.postMessage({type,quality});}catch(e){close(e);}
  });
 }
 function load(){
  if(ready)return Promise.resolve();
  if(loading)return loading;
  const attempt=generation;
  onStatus("loading",quality);
  worker=makeWorker();const current=worker;
  current.onerror=()=>{if(worker===current)close(new Error("Local recognition worker failed"));};
  current.onmessageerror=()=>{if(worker===current)close(new Error("Local recognition message failed"));};
  current.onmessage=({data})=>{
   if(worker!==current||!pending)return;
   if(data.type==="uncertain"){
    const p=pending;pending=null;clearTimeout(p.timer);
    p.reject(Object.assign(new Error("I couldn’t confirm the words. Please repeat that"),{uncertain:true}));
    return;
   }
   if(data.type==="error"){close(new Error(data.message));return;}
   if(data.type!=="ready"&&data.type!=="result")return;
   const p=pending;pending=null;clearTimeout(p.timer);
   if(data.type==="ready"){ready=true;p.resolve();}
   else if(typeof data.text==="string")p.resolve(data.text.trim());
   else p.reject(new Error("Invalid transcript"));
  };
  loading=request("load",null,loadTimeout).then(()=>{
   if(worker===current)onStatus("ready",quality);
  }).catch(error=>{
   if(worker===current)close(error);
   if(worker||generation!==attempt+1||error.message==="Local recognizer closed")throw error;
   if(quality==="parakeet"){
    quality="moonshine";
    return load();
   }
   onStatus("failed",quality);
   throw error;
  });
  return loading;
 }
 return {load,close,async recognize(audio){
  if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw new Error("Expected 16 kHz mono PCM");
  await load();
  const started=generation;
  try{return await request("transcribe",audio,recognitionTimeout);}catch(error){
   if(worker||generation!==started+1||error.message==="Local recognizer closed")throw error;
   // Recover once from a terminated worker, never bypass owner verification.
   await load();return request("transcribe",audio,recognitionTimeout);
  }
 }};
}
