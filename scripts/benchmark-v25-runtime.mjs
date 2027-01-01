// Actual local runtime benchmark on identical deterministic fixtures, no paid
// API calls, network, live owner data or consciousness metrics.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";
import {advanceRuntime,RUNTIME_KEY} from "../persistent-runtime.js";
const path=process.argv[2];if(!path)throw Error("Usage: node scripts/benchmark-v24.mjs /path/to/V24/persistent-runtime.js");
const baseline=readFileSync(path,"utf8").replace(/from "(\.\/[^"]+)"/g,(_,p)=>'from "'+pathToFileURL(resolve(p==="./cognitive-workspace.mjs"?resolve(path,"../cognitive-workspace.mjs"):p)).href+'"');
const old=(await import("data:text/javascript;base64,"+Buffer.from(baseline).toString("base64"))).advanceRuntime;
const start=Date.parse("2026-12-31T20:00:00Z"),step=60000,events=100;
async function run(fn){
 let now=start;let modelCalls=0;
 const data=new Map(),kv=new Map();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),transaction:fn=>fn(store)};
 const env={MEMORY:{get:async k=>structuredClone(kv.get(k)),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>({revokedBefore:0}),research:async()=>{modelCalls++;return []},reflect:async()=>{modelCalls++;return {success:true}}};
 const began=performance.now();
 let view;
 for(let i=0;i<events;i++){
  now=start+i*step;
  kv.set("engineering:last-report",{at:new Date(now).toISOString(),ok:i%9!==0,checks:[]});
  kv.set("alfred-organizer-v1",[{kind:"task",title:"Fixture task",date:"2026-12-31",time:"",done:i%3===0}]);
  const r=await fn(env,store,{kind:"session",id:"event:"+i},0,opts);
  view=r.view;
 }
 const elapsed=performance.now()-began,s=data.get(RUNTIME_KEY);
 return {msPerEvent:elapsed/events,scored:s.predictiveModel.calibration.scored,episodes:view.cognitiveWorkspace?.episodeCount??0,proposals:view.cognitiveWorkspace?.proposals.length??0,brier:view.cognitiveWorkspace?.calibration.brier??null,modelCalls,stateBytes:Buffer.byteLength(JSON.stringify(s)),revision:view.revision};
}
await run(old);await run(advanceRuntime);
const samples=[[],[]],results=[];
for(let i=0;i<5;i++)for(const j of i%2?[1,0]:[0,1]){const result=await run(j?advanceRuntime:old);samples[j].push(result.msPerEvent);results[j]=result;}
const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
const [v24,v25]=results;const a=median(samples[0]),b=median(samples[1]);
console.log(JSON.stringify({eventsPerRun:events,scope:"isolated Node wall-clock runtime with in-memory KV and DO; synthetic diagnostic outcomes; not live inference or user data",v24:{...v24,msPerEvent:+a.toFixed(4)},v25:{...v25,msPerEvent:+b.toFixed(4)},overheadPercent:+((b/a-1)*100).toFixed(2),note:"Compares V24 and V25 unified runtime using identical deterministic reports. Lower Brier is better; no general intelligence conclusions."},null,2));
