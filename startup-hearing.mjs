// A microphone may be attached while the public local speech model loads.
// Only a verified utterance may wait here; at most one, with a hard deadline.
// Cancellation never lets delayed model completion publish a stale utterance.
export function createStartupHearing({recognizer,signal,maxWaitMs=12000,setTimer=setTimeout,clearTimer=clearTimeout}){
 let ready=false,waiting=false;
 const loaded=Promise.resolve().then(()=>{signal.throwIfAborted();return recognizer.load();})
  .then(()=>{signal.throwIfAborted();ready=true;});
 loaded.catch(()=>{});
 return {
  get ready(){return ready&&!signal.aborted;},loaded,
  async recognize(audio){
   signal.throwIfAborted();
   if(!ready){
    if(waiting)throw Error("Hearing is preparing; please repeat when ready.");
    waiting=true;
    let timer,onAbort;
    try{
     await Promise.race([loaded,new Promise((_,reject)=>{
      timer=setTimer(()=>reject(Error("Hearing is still preparing. Please repeat when ready.")),maxWaitMs);
      onAbort=()=>reject(signal.reason||Error("Listening stopped"));
      signal.addEventListener("abort",onAbort,{once:true});
     })]);
    }finally{waiting=false;clearTimer(timer);if(onAbort)signal.removeEventListener("abort",onAbort);}
   }
   signal.throwIfAborted();
   const text=await recognizer.recognize(audio);
   signal.throwIfAborted();
   return text;
  }
 };
}
