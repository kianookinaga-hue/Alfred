import {recognizedSpeech} from "./transcript-text.mjs";
// Provider-independent streaming session controller. Inject local recognizer and owner gate.
export function createAuditoryCore({recognizer,verify,onFinal,onError=()=>{},maxSamples=320000}){
 if(!recognizer?.recognize||typeof verify!=="function"||typeof onFinal!=="function")throw Error("Missing auditory dependency");
 let generation=0,active=false,busy=false,pending=null;
 async function drain(){
  if(busy)return;busy=true;
  try{while(active&&pending){
   const job=pending;pending=null;
   try{
    if(await verify(job.audio)!==true||!active||job.generation!==generation)continue;
    const result=await recognizer.recognize(job.audio);
    const text=recognizedSpeech(result);
    if(active&&job.generation===generation&&text)onFinal(text);
   }catch(e){if(active&&job.generation===generation)onError(e);}
  }}finally{busy=false;}
 }
 return {
  start(){generation++;active=true;pending=null;},
  stop(){generation++;active=false;pending=null;},
  submit(audio){
   if(!active||!(audio instanceof Float32Array)||!audio.length||audio.length>maxSamples||pending)return false;
   pending={audio:audio.slice(),generation};void drain();return true;
  }
 };
}
