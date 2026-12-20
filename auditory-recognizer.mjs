import {recognizedSpeech} from "./transcript-text.mjs";
// Local model adapter for createAuditoryCore; no speech API or automatic fallback.
export function createLocalRecognizer({makeWorker=()=>new Worker("./whisper-trial-worker.js",{type:"module"}),loadTimeout=180000,recognitionTimeout=45000}={}){
 let worker=null, pending=null, ready=false, loading=null;
 function close(reason=new Error("Local recognizer closed")){
  const old=worker;worker=null;ready=false;loading=null;
  old?.terminate();
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(reason);}
 }
 function request(type,audio,timeout){
  if(pending)return Promise.reject(new Error("Local recognizer busy"));
  return new Promise((resolve,reject)=>{
   pending={resolve,reject,timer:setTimeout(()=>close(new Error("Local recognition timed out")),timeout)};
   try{worker.postMessage(audio?{type,audio}:{type});}catch(e){close(e);}
  });
 }
 function load(){
  if(ready)return Promise.resolve();
  if(loading)return loading;
  worker=makeWorker();const current=worker;
  current.onerror=()=>{if(worker===current)close(new Error("Local recognition worker failed"));};
  current.onmessage=({data})=>{
   if(worker!==current||!pending)return;
   if(data.type==="error"){close(new Error(data.message));return;}
   if(data.type!=="ready"&&data.type!=="result")return;
   const p=pending;pending=null;clearTimeout(p.timer);
   if(data.type==="ready"){ready=true;p.resolve();}
   else if(typeof data.text==="string")p.resolve(recognizedSpeech(data.text));
   else p.reject(new Error("Invalid transcript"));
  };
  loading=request("load",null,loadTimeout);return loading;
 }
 return {load,close,async recognize(audio){
  if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw new Error("Expected 16 kHz mono PCM");
  await load();return request("transcribe",audio,recognitionTimeout);
 }};
}

// One resident speech engine at a time. Retry the same verified PCM only when
// the fast engine fails, not when it legitimately recognizes no speech.
export function createAdaptiveRecognizer({
 mode="auto",
 makeFast=()=>createLocalRecognizer({makeWorker:()=>new Worker("./fast-hearing-worker.mjs?v=1",{type:"module"}),loadTimeout:45000,recognitionTimeout:18000}),
 makeWhisper=()=>createLocalRecognizer(),
 onStatus=()=>{}
}={}){
 let current=null,engine=null,closed=false,loading=null,busy=false;
 const guard=()=>{if(closed)throw Error("Local recognizer closed");};
 function select(name){
  guard();
  current?.close();
  current=null;
  engine=name;
  onStatus(name==="moonshine"?"Loading fast local hearing…":"Loading original Whisper…");
  current=name==="moonshine"?makeFast():makeWhisper();
  return current;
 }
 async function original(){
  const worker=select("whisper");
  await worker.load();guard();
  onStatus("Original Whisper ready");
 }
 function load(){
  guard();
  if(loading)return loading;
  loading=(async()=>{
   if(mode==="whisper"){await original();return;}
   try{
    await select("moonshine").load();guard();
    onStatus("Fast local hearing ready");
   }catch(error){
    guard();
    await original();
   }
  })();
  return loading;
 }
 return {
  get engine(){return engine;},load,
  close(){closed=true;current?.close();current=null;},
  async recognize(audio){
   if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw Error("Expected 16 kHz mono PCM");
   guard();if(busy)throw Error("Local recognizer busy");busy=true;
   try{
    await load();guard();
    try{const text=await current.recognize(audio);guard();return text;}
    catch(error){
     guard();
     if(engine!=="moonshine")throw error;
     await original();guard();
     const text=await current.recognize(audio);guard();return text;
    }
   }finally{busy=false;}
  }
 };
}
