// Moonshine's variable-length encoder avoids Whisper's fixed 30-second input.
// This runtime is local; only the public model and runtime are fetched.
export async function prepareFastHearing(pipeline,env,report=()=>{}){
 env.allowLocalModels=false;
 env.useBrowserCache=true;
 env.backends.onnx.wasm.numThreads=1;
 const candidate=await pipeline("automatic-speech-recognition","onnx-community/moonshine-tiny-ONNX",{
  device:"wasm",dtype:"q8",progress_callback:report
 });
 try{
  // Transformers.js 3.8.1 MoonshineProcessor.batch_decode needs the
  // pipeline tokenizer (upstream huggingface/transformers.js#1738).
  if(!candidate.processor||!candidate.tokenizer)throw Error("Moonshine tokenizer unavailable");
  if(!candidate.processor.tokenizer)candidate.processor.tokenizer=candidate.tokenizer;
  const recognize=async audio=>{
   if(!(audio instanceof Float32Array)||!audio.length||audio.length>320000)throw Error("Invalid 16 kHz PCM");
   const result=await candidate(audio,{return_timestamps:false,do_sample:false});
   if(typeof result?.text!=="string")throw Error("Invalid Moonshine transcript");
   return result.text.trim();
  };
  // Compatibility check using synthetic silence; never published as a transcript.
  await recognize(new Float32Array(16000));
  return recognize;
 }catch(error){try{await candidate.dispose?.();}catch{}throw error;}
}
