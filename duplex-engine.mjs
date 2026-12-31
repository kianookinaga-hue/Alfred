// Shared local microphone intake and reply lifecycle. Rejected audio never
// reaches recognition or interruption. Partial text is UI-only.
export function createDuplexEngine({
 recognize,verify,route=text=>text,respond,interrupt=()=>{},onPartial=()=>{},
 onError=()=>{},onOverflow=()=>{},onRejected=()=>{},maxPending=3,parallelLocalRecognition=false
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
  if(typeof text!=="string"||!text.trim()||/^\[\s*(?:BLANK_AUDIO|SILENCE|NO_SPEECH)\s*\]?$/i.test(text.trim())){onRejected("empty");return false;}
  const accepted=route(text.trim(),metadata);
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
      const local=parallelLocalRecognition?Promise.resolve().then(()=>recognize(job.audio)).then(text=>({text}),error=>({error})):null;
      const proof=await verify(job.audio);
      const result=local?await local:null;
      if(current(job.generation)&&(proof===true||proof?.matched===true)){
       if(result?.error)throw result.error;
       const text=local?result.text:await recognize(job.audio,proof);
       if(job.rejectTranscript?.(text))continue;
       accepted=publish(text,{ownerVerified:proof?.matched===true,speechEndedAt:Number.isFinite(job.audio?.speechEndedAt)?job.audio.speechEndedAt:null},job.generation);
      }else if(current(job.generation))onRejected("speaker");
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
  partial(text){if(active&&typeof text==="string"&&text.trim())onPartial(text.trim());},
  submit(audio,rejectTranscript=null){
   if(!active)return Promise.resolve(false);
   if(queue.length>=maxPending){onOverflow();return Promise.resolve(false);}
   return new Promise(resolve=>{queue.push({audio,rejectTranscript,generation:epoch,resolve});void drain();});
  }
 };
}
