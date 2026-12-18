// Shared live microphone intake and reply lifecycle. Rejected audio never
// reaches recognition or interruption. Partial text is UI-only.
export function createDuplexEngine({
 recognize,verify,route=text=>text,respond,interrupt=()=>{},onPartial=()=>{},
 onError=()=>{},onOverflow=()=>{},maxPending=3
}){
 let epoch=0,active=false,queue=[],draining=false,reply=null;
 const current=generation=>active&&generation===epoch;
 function reset(){
  epoch++;
  reply?.abort();reply=null;
  for(const job of queue.splice(0))job.resolve(false);
 }
 function publish(text,metadata,generation){
  if(!current(generation)||typeof text!=="string"||!text.trim())return false;
  const accepted=route(text.trim(),metadata);
  if(typeof accepted!=="string"||!accepted.trim()||!current(generation))return false;
  reply?.abort();interrupt();
  const controller=new AbortController();reply=controller;
  Promise.resolve().then(()=>{
   if(current(generation)&&!controller.signal.aborted)return respond(accepted.trim(),controller.signal);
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
      const proof=await verify(job.audio);
      if(current(job.generation)&&(proof===true||proof?.matched===true)){
       const text=await recognize(job.audio,proof);
       accepted=publish(text,{ownerVerified:proof?.matched===true},job.generation);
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
  // Only the established live transcription socket may call this entry point.
  // It cannot assert biometric verification.
  acceptTranscript(text){
   try{return publish(text,{ownerVerified:false},epoch);}
   catch(error){if(active)onError(error);return false;}
  },
  partial(text){if(active&&typeof text==="string"&&text.trim())onPartial(text.trim());},
  submit(audio){
   if(!active)return Promise.resolve(false);
   if(queue.length>=maxPending){onOverflow();return Promise.resolve(false);}
   return new Promise(resolve=>{queue.push({audio,generation:epoch,resolve});void drain();});
  }
 };
}
