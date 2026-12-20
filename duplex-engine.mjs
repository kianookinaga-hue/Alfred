import {recognizedSpeech} from "./transcript-text.mjs";
// Shared local microphone intake and reply lifecycle. Rejected audio never
// reaches recognition or interruption. Partial text is UI-only.
export function createDuplexEngine({
 recognize,verify,route=text=>text,respond,interrupt=()=>{},onPartial=()=>{},
 onError=()=>{},onOverflow=()=>{},onNoSpeech=()=>{},maxPending=3,clock=()=>performance.now()
}){
 let epoch=0,active=false,queue=[],draining=false,reply=null;
 const current=generation=>active&&generation===epoch;
 function reset(){
  epoch++;
  reply?.abort();reply=null;
  for(const job of queue.splice(0))job.resolve(false);
 }
 function publish(text,metadata,generation){
  if(!current(generation))return false;
  const heard=recognizedSpeech(text);
  if(!heard){onNoSpeech();return false;}
  const accepted=route(heard,metadata);
  if(typeof accepted!=="string"||!accepted.trim()||!current(generation))return false;
  reply?.abort();interrupt();
  const controller=new AbortController();reply=controller;
  Promise.resolve().then(()=>{
   if(current(generation)&&!controller.signal.aborted)return respond(accepted.trim(),controller.signal,metadata);
  }).catch(error=>{
   if(current(generation)&&!controller.signal.aborted)onError(error);
  });
  return true;
 }
 async function drain(){
  if(draining)return;
  draining=true;
  try{
   while(queue.length){
    const job=queue.shift();let accepted=false;
    try{
     if(current(job.generation)){
      const started=clock(),proof=await verify(job.audio),verified=clock();
      if(current(job.generation)&&(proof===true||proof?.matched===true)){
       const text=await recognize(job.audio,proof);
       const recognized=clock();
       const timing={queueMs:Math.max(0,started-job.queuedAt),verificationMs:Math.max(0,verified-started),recognitionMs:Math.max(0,recognized-verified)};
       accepted=publish(text,{ownerVerified:proof?.matched===true,timing},job.generation);
      }
     }
    }catch(error){if(current(job.generation))onError(error);}
    finally{job.resolve(accepted);}
   }
  }finally{draining=false;}
 }
 return {
  get recognitionPending(){return draining||queue.length>0;},
  start(){reset();active=true;},
  stop(){active=false;reset();},
  partial(text){const heard=recognizedSpeech(text);if(active&&heard)onPartial(heard);},
  submit(audio){
   if(!active)return Promise.resolve(false);
   if(queue.length>=maxPending){onOverflow();return Promise.resolve(false);}
   return new Promise(resolve=>{queue.push({audio,generation:epoch,resolve,queuedAt:clock()});void drain();});
  }
 };
}
