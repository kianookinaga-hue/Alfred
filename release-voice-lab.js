// Owner-invoked, ephemeral acceptance test. No microphone, storage, or network access here.
((root)=>{
 const phrases=Object.freeze([
  "Hey Alfred.","Can you hear me now?","What time is it in Hawaii?",
  "Could you help me organize my tasks?","The quick brown fox jumps over the lazy dog.",
  "When I finish work, remind me to check my calendar and prepare for tomorrow."
 ]);
 const words=text=>String(text??"").toLowerCase().match(/[a-z0-9]+(?:'[a-z0-9]+)?/g)||[];
 function wordErrors(expected,actual){
  const a=words(expected),b=words(actual);let row=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+Number(a[i-1]!==b[j-1]));row=next;}
  return {errors:row[b.length],words:a.length,exact:row[b.length]===0};
 }
 const quantile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(p*values.length)-1]:null;
 const validMs=x=>Number.isFinite(x)&&x>=0?Math.round(x):null;
 function createVoiceLab(){
  let generation=0,active=false,index=0,phase="idle",job=null,results=[],device="";
  const current=j=>active&&job===j&&j.generation===generation;
  function start(label){generation++;active=true;index=0;phase="armed";job=null;results=[];device=String(label||"Unspecified");}
  function stop(){generation++;active=false;phase="idle";job=null;results=[];device="";}
  function begin(text){
   if(!active||phase!=="armed"||typeof text!=="string"||!text.trim())return null;
   job={generation,index,expected:phrases[index],heard:text.slice(0,500),...wordErrors(phrases[index],text.slice(0,500))};
   phase="playing";return job;
  }
  function finish(j,metrics={},played=false,interrupted=false){
   if(!current(j)||phase!=="playing")return false;
   results.push({errors:j.errors,words:j.words,exact:j.exact,scheduledMs:validMs(metrics.scheduledMs),
    transcriptMs:validMs(metrics.transcriptMs),schedulingGaps:Number.isInteger(metrics.schedulingGaps)&&metrics.schedulingGaps>=0?metrics.schedulingGaps:null,
    played:played===true,interrupted:interrupted===true,audio:null,heard:j.heard});
   job=null;phase="review";return true;
  }
  function missed(){
   if(!active||phase!=="armed")return false;
   const metrics=wordErrors(phrases[index],"");
   results.push({...metrics,scheduledMs:null,transcriptMs:null,schedulingGaps:null,played:false,interrupted:false,audio:null,heard:""});phase="review";return true;
  }
  function rate(clear){if(active&&phase==="review"&&results.at(-1)?.played&&typeof clear==="boolean")results.at(-1).audio=clear;}
  function next(){
   if(!active||phase!=="review")return false;
   generation++;index++;phase=index<phrases.length?"armed":"done";return true;
  }
  function snapshot(){
   const measured=results.map(x=>x.scheduledMs).filter(x=>x!==null);
   const hearing=results.map(x=>x.transcriptMs).filter(x=>x!==null);
   const totalWords=results.reduce((n,x)=>n+x.words,0),errors=results.reduce((n,x)=>n+x.errors,0);
   return {active,generation,index,phase,device,phrase:phrases[index]??"",total:phrases.length,completed:results.length,
    exact:results.filter(x=>x.exact).length,wordErrorRate:totalWords?errors/totalWords:null,
    latestHeard:job?.heard??results.at(-1)?.heard??"",canRate:phase==="review"&&results.at(-1)?.played===true,played:results.filter(x=>x.played).length,
    interrupted:results.filter(x=>x.interrupted).length,clear:results.filter(x=>x.audio===true).length,
    cutouts:results.filter(x=>x.audio===false).length,rated:results.filter(x=>x.audio!==null).length,
    latencySamples:measured.length,p50:quantile(measured,.5),p95:quantile(measured,.95),
    hearingP50:quantile(hearing,.5),hearingSamples:hearing.length,
    gaps:results.reduce((n,x)=>n+(x.schedulingGaps??0),0)};
  }
  return {get active(){return active},get generation(){return generation},get playing(){return active&&phase==="playing"},start,stop,begin,finish,missed,rate,next,snapshot,current};
 }
 root.AlfredReleaseVoiceLab={createVoiceLab,wordErrors,phrases};
})(globalThis);
