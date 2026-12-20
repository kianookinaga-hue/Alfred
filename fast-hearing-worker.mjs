import {prepareFastHearing} from "./fast-hearing-core.mjs?v=1";
let recognize;
self.onmessage=async({data})=>{
 try{
  if(data.type==="load"){
   const {pipeline,env}=await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1");
   recognize=await prepareFastHearing(pipeline,env,p=>self.postMessage({type:"progress",status:p.status,progress:p.progress}));
   self.postMessage({type:"ready"});
  }else if(data.type==="transcribe"){
   if(!recognize)throw Error("Model not ready");
   const start=performance.now(),text=await recognize(data.audio);
   self.postMessage({type:"result",text,elapsed:performance.now()-start});
  }
 }catch(e){self.postMessage({type:"error",message:String(e.message||e)});}
};
