// The only network activity is fetching public model/runtime files. PCM stays in this worker.
let model,loadCPU,accelerated=false;
async function initRecognizer(pipeline,quality,progress_callback,gpu){
 const create=options=>pipeline("automatic-speech-recognition",quality==="base"?"Xenova/whisper-base.en":"Xenova/whisper-tiny.en",{...options,progress_callback});
 loadCPU=()=>create({device:"wasm",dtype:"q8"});
 accelerated=false;
 if(quality==="gpu"&&gpu){
  try{
   const adapter=await gpu.requestAdapter();
   if(adapter&&!adapter.isFallbackAdapter&&adapter.features.has("shader-f16")){
    model=await create({device:"webgpu",dtype:"fp16"});
    accelerated=true;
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
async function decode(audio){
 const options={return_timestamps:false,do_sample:false,logits_processor:[projectVocabulary]};
 try{return await model(audio,options);}
 catch(error){
  if(!accelerated)throw error;
  accelerated=false;
  try{await model.dispose?.();}catch{}
  model=await loadCPU();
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
  self.postMessage({type:"ready",accelerated});
 }else if(data.type==="transcribe"){
  if(!model||!(data.audio instanceof Float32Array)||data.audio.length>320000)throw Error("Model not ready or invalid sample");
  const start=performance.now();
  // Normalize quiet speech conservatively without clipping or amplifying silence.
  let peak=0;for(const x of data.audio)peak=Math.max(peak,Math.abs(x));
  const gain=peak>0.015?Math.min(3,0.8/peak):1;
  const audio=gain>1?Float32Array.from(data.audio,x=>x*gain):data.audio;
  const result=await decode(audio);
  if(typeof result.text!=="string")throw Error("Invalid transcript");
  self.postMessage({type:"result",text:result.text.trim(),elapsed:performance.now()-start});
 }
 }catch(e){self.postMessage({type:"error",message:String(e.message||e)});}
};
