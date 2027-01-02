import {performance} from "node:perf_hooks";
import {readFileSync,copyFileSync,unlinkSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import vm from "node:vm";
import {runAlfredConversation as current} from "../brain.js";
const baseline=process.argv[2];if(!baseline)throw Error("Pass path to V49 source directory");
const summary=a=>{const sorted=[...a].sort((a,b)=>a-b);return {p50Ms:+sorted[Math.floor(a.length*.5)].toFixed(3),p95Ms:+sorted[Math.min(a.length-1,Math.floor(a.length*.95))].toFixed(3),samples:a.length};};
function moduleVM(dir,name){const scope={atob,performance,setTimeout,clearTimeout};vm.runInNewContext(readFileSync(dir+"/"+name,"utf8"),scope);return scope;}
function cpu(dir){
 const q=moduleVM(dir,"speech-queue.js").AlfredVoicePayload;
 const history=Array.from({length:12},(_,i)=>({role:i%2?"assistant":"user",content:"A private synthetic conversation. ".repeat(40)}));
 const facts=Array.from({length:100},(_,i)=>({content:"Synthetic fact "+i+" ".repeat(8)}));
 const ready=q.prepare(history,facts),payload=[];
 for(let i=0;i<1000;i++){const t=performance.now();q.build("Explain gravity",true,true,ready);payload.push(performance.now()-t);}
 const v=moduleVM(dir,"signature.js"),clip=Buffer.from(new Int16Array(48000).fill(2000).buffer).toString("base64");v.AlfredSamples={here:clip,thanks:clip};
 const s=v.AlfredSignature,pcm=[];
 for(let i=0;i<100;i++){const t=performance.now();s.prepared(i%2?s.lines.here:s.lines.thanks,null);pcm.push(performance.now()-t);}
 return {payloadBuild:summary(payload),alternatingExactPCM:summary(pcm)};
}
const tmp=new URL("../.v49-brain-benchmark.mjs",import.meta.url);copyFileSync(baseline+"/brain.js",tmp);
try{
 const old=(await import(pathToFileURL(tmp.pathname))).runAlfredConversation;
 async function context(run,message){
  const timings=[],first=[],prompts=[];let notificationReads=0,providerCalls=0;
  for(let i=0;i<5;i++){
   const memory={async get(k){await sleep(8);return k==="alfred-profile-v2"?{version:2,facts:["Synthetic preference"]}:null;},async put(){}};
   const env={MEMORY:memory,PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:async()=>{notificationReads++;await sleep(120);return Response.json({history:{version:1,records:[{app:"alfred",status:"accepted",body:"Synthetic message"}]}})}})},AI:{run:async(model,opt)=>{providerCalls++;prompts.push(opt.messages[0].content.length);await sleep(50);return new ReadableStream({async start(c){await sleep(90);c.enqueue(new TextEncoder().encode('data: {"response":"Gravity attracts matter."}\n\ndata: [DONE]\n\n'));c.close();}});}}};
   const stream=await run(message,env,{stream:true,body:{speechTiming:true,speechPipeline:true,history:[{role:"user",content:"Synthetic prior turn"}]},model:"same-quality-model",authorizedEpoch:0,extraContext:async()=>"Synthetic duty context"});
   const text=await new Response(stream).text(),frames=text.split("\n").filter(x=>x.startsWith("data: {")).map(x=>JSON.parse(x.slice(6)));
   const metric=frames.find(x=>x.timing?.providerFirstTextMs!==undefined).timing;timings.push(metric.contextMs);first.push(metric.serverFirstTextMs);
  }
  return {context:summary(timings),serverFirstText:summary(first),notificationReads,providerCalls,promptCharacters:prompts[0]};
 }
 console.log(JSON.stringify({scope:"Real local CPU timings; Worker context/model timings use synthetic KV (8ms), notification service (120ms), model open (50ms) and first token (90ms). NOT actual live provider or physical iPhone audio.",v49CPU:cpu(baseline),v50CPU:cpu("."),v49Independent:await context(old,"Explain gravity"),v50Independent:await context(current,"Explain gravity"),v50Personal:await context(current,"Explain my gravity project")},null,2));
}finally{unlinkSync(tmp);}
