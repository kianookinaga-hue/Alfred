import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
const baseline=process.argv[2];
async function run(path){
 const source=await readFile(path,'utf8'),results=[];
 for(let i=0;i<5;i++){
  const ctx={setTimeout,clearTimeout,performance};vm.runInNewContext(source,ctx);
  let current,started,resolveRearm,t0;
  const rearmed=new Promise(r=>resolveRearm=r);
  class SR{
   constructor(){current=this;}
   start(){this.onstart?.();this.onaudiostart?.();if(t0!==undefined){started=performance.now();resolveRearm();}}
   abort(){this.onend?.();}
  }
  const h=ctx.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,immediateListening:true,liveDuplex:true,continuousRecovery:true,route:t=>t,respond:()=>sleep(700)});
  h.start();current.onresult({resultIndex:0,results:[Object.assign([{transcript:'Explain the project',confidence:.99}],{isFinal:true})]});
  await sleep(0);h.markAudio();t0=performance.now();current.onend();
  await Promise.race([rearmed,sleep(2000)]);h.stop();
  if(started===undefined)throw Error('Recognition did not rearm');
  results.push(Math.round(started-t0));await sleep(710);
 }
 return {samplesMs:results,medianMs:[...results].sort((a,b)=>a-b)[2]};
}
console.log(JSON.stringify({measurement:'Wall-clock adapter rearm; synthetic recognizer and 700ms reply, not iPhone or audible latency',...(baseline?{V48:await run(baseline)}:{}),V49:await run(new URL('../native-hearing.js',import.meta.url))},null,2));
