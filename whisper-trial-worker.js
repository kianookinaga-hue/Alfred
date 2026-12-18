// Network activity is limited to obtaining public model/runtime files.
// Audio is processed in this dedicated worker and is never posted to a service.
const MODELS={tiny:"Xenova/whisper-tiny.en",base:"Xenova/whisper-base.en"};
let model,loading=false,busy=false;
self.onmessage=async({data})=>{
  if(data?.type==="load"){
    if(loading||model)return;
    loading=true;
    try{
      const modelId=MODELS[data.model];
      if(!modelId)throw Error("Unknown local model");
      const {pipeline,env}=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
      env.allowLocalModels=false;env.useBrowserCache=true;
      env.backends.onnx.wasm.numThreads=1;
      model=await pipeline("automatic-speech-recognition",modelId,{device:"wasm",dtype:"q8",
        progress_callback:p=>self.postMessage({type:"progress",status:p.status,progress:p.progress})});
      self.postMessage({type:"warming"});
      // Load the execution graph before starting the microphone.
      await model(new Float32Array(16000),{return_timestamps:false,do_sample:false,max_new_tokens:8});
      self.postMessage({type:"ready",model:data.model});
    }catch(e){model=null;self.postMessage({type:"load-error",message:String(e.message||e)});}
    finally{loading=false;}
    return;
  }
  if(data?.type!=="transcribe")return;
  if(busy){self.postMessage({type:"error",id:data.id,message:"Local recognizer busy."});return;}
  busy=true;
  try{
    if(!model||!(data.audio instanceof Float32Array)||data.audio.length>300000||!data.audio.length)throw Error("Model not ready or invalid sample");
    const start=performance.now();
    const result=await model(data.audio,{return_timestamps:false,do_sample:false});
    if(typeof result.text!=="string")throw Error("Invalid transcript");
    self.postMessage({type:"result",id:data.id,text:result.text.trim(),elapsed:performance.now()-start});
  }catch(e){self.postMessage({type:"error",id:data.id,message:String(e.message||e)});}
  finally{busy=false;}
};
