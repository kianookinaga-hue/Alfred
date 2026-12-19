// Local model adapter for createAuditoryCore; no speech API or automatic fallback.
export function createLocalRecognizer({makeWorker=()=>new Worker("./whisper-trial-worker.js",{type:"module"}),loadTimeout=180000,recognitionTimeout=45000,onProgress=()=>{}}={}){
 let worker=null, pending=null, ready=false, loading=null;
 function close(reason=new Error("Local recognizer closed")){
  const old=worker;worker=null;ready=false;loading=null;
  try{old?.terminate();}catch{}
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(reason);}
 }
 function request(type,audio,timeout){
  if(pending)return Promise.reject(new Error("Local recognizer busy"));
  if(!worker)return Promise.reject(new Error("Local recognizer closed"));
  return new Promise((resolve,reject)=>{
   const job={resolve,reject,type,expected:type==="load"?"ready":"result",timeout,timer:null};
   pending=job;
   arm(job);
   try{worker.postMessage(audio?{type,audio}:{type});}catch(e){close(e);}
  });
 }
 function arm(job){
  clearTimeout(job.timer);
  job.timer=setTimeout(()=>{if(pending===job)close(new Error(job.type==="load"?"Local hearing model download stalled. Reconnect and try again.":"Local recognition timed out. Please repeat."));},job.timeout);
 }
 function load(){
  if(ready)return Promise.resolve();
  if(loading)return loading;
  try{worker=makeWorker();}catch(error){return Promise.reject(error);}
  const current=worker;
  current.onerror=()=>{if(worker===current)close(new Error("Local recognition worker failed"));};
  current.onmessage=({data})=>{
   if(worker!==current||!pending)return;
   if(data.type==="error"){close(new Error(data.message));return;}
   if(data.type==="progress"&&pending.type==="load"){arm(pending);onProgress(data);return;}
   if(data.type!==pending.expected)return;
   const p=pending;pending=null;clearTimeout(p.timer);
   if(data.type==="ready"){ready=true;p.resolve();}
   else if(typeof data.text==="string")p.resolve(data.text.trim());
   else p.reject(new Error("Invalid transcript"));
  };
  loading=request("load",null,loadTimeout);return loading;
 }
 return {load,close,async recognize(audio){
  if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw new Error("Expected 16 kHz mono PCM");
  await load();
  if(!ready||!worker)throw new Error("Local recognizer closed");
  return request("transcribe",audio,recognitionTimeout);
 }};
}
