export function createDuplexEngine({recognize,verify,respond,interrupt,onError=()=>{}}){
 let epoch=0,active=false,queue=Promise.resolve(),reply=null;
 return {
 start(){active=true;epoch++;},
 stop(){active=false;epoch++;reply?.abort();reply=null;},
 submit(audio){
 if(!active)return Promise.resolve(false);
 const generation=epoch;
 const work=async()=>{
 if(!active||generation!==epoch)return false;
 try{
 if(await verify(audio)!==true||!active||generation!==epoch)return false;
 const text=await recognize(audio);
 if(!active||generation!==epoch||typeof text!=="string"||!text.trim())return false;
 reply?.abort();interrupt();const controller=new AbortController();reply=controller;
 Promise.resolve().then(()=>respond(text.trim(),controller.signal)).catch(e=>{if(!controller.signal.aborted)onError(e);});
 return true;
 }catch(e){if(active&&generation===epoch)onError(e);return false;}
 };
 const result=queue.then(work);queue=result.catch(()=>{});return result;
 }
 };
}
