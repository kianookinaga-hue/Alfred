// The only network activity is fetching public model/runtime files. PCM stays in this worker.
let model;
self.onmessage=async({data})=>{
 try{
 if(data.type==="load"){
  const {pipeline,env}=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
  env.allowLocalModels=false;env.useBrowserCache=true;
  env.backends.onnx.wasm.numThreads=1;
  const progress_callback=p=>self.postMessage({type:"progress",status:p.status,progress:p.progress});
  const load=device=>pipeline("automatic-speech-recognition","Xenova/whisper-tiny.en",{device,dtype:device==="webgpu"?"fp32":"q8",progress_callback});
  if(self.navigator?.gpu){
   try{model=await load("webgpu");await model(new Float32Array(16000),{return_timestamps:false,do_sample:false});}
   catch{try{await model?.dispose();}catch{}model=null;}
  }
  if(!model)model=await pipeline("automatic-speech-recognition","Xenova/whisper-tiny.en",{device:"wasm",dtype:"q8",progress_callback});
  self.postMessage({type:"ready"});
 }else if(data.type==="transcribe"){
  if(!model||!(data.audio instanceof Float32Array)||data.audio.length>320000)throw Error("Model not ready or invalid sample");
  const start=performance.now();
  const result=await model(data.audio,{return_timestamps:false,do_sample:false});
  if(typeof result.text!=="string")throw Error("Invalid transcript");
  self.postMessage({type:"result",text:result.text.trim(),elapsed:performance.now()-start});
 }
 }catch(e){self.postMessage({type:"error",message:String(e.message||e)});}
};
