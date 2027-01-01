// Actual local runtime CPU/wall-clock with synthetic owner requests, in-memory
// storage, mocked existing background providers; no live network or user data.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";
import {advanceRuntime,RUNTIME_KEY} from "../persistent-runtime.js";
const path=process.argv[2];if(!path)throw Error("Usage: node scripts/benchmark-v28.mjs /path/to/V27/persistent-runtime.js");
const baseline=readFileSync(path,"utf8").replace(/from "(\.\/[^"]+)"/g,(_,p)=>'from "'+pathToFileURL(resolve(p)).href+'"');
const old=(await import("data:text/javascript;base64,"+Buffer.from(baseline).toString("base64"))).advanceRuntime;
const start=Date.parse("2026-12-01T07:50:00-10:00"),MIN=60000,DAY=86400000,events=120;
async function run(fn){
 let now=start,backgroundCalls=0,view;
 const data=new Map(),kv=new Map();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),transaction:f=>f(store)};
 const env={MEMORY:{get:async k=>structuredClone(kv.get(k)),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>({revokedBefore:0}),research:async()=>{backgroundCalls++;return []},reflect:async()=>{backgroundCalls++;return {success:true}}};
 const began=performance.now();
 for(let i=0;i<events;i++){
  const d=Math.floor(i/6),j=i%6,offsets=[0,20,100,140,180,240];now=start+d*DAY+offsets[j]*MIN;
  kv.set("engineering:last-report",{at:new Date(now).toISOString(),ok:i%9!==0,checks:[{name:"memory-read",ok:i%9!==0}]});
  kv.set("batcomputer-bridge-status-v1",{updated:now-(j%3===0?5*MIN:1000)});
  kv.set("alfred-organizer-v1",[{kind:"task",title:"Fixture task",date:new Date(now-36000000).toISOString().slice(0,10),time:"",done:j===5}]);
  const event=j===1&&d%5!==4?{kind:"turn",id:"event:"+i,user:"plan my day",assistant:"Fixture response"}:j===1||j===4?{kind:"turn",id:"event:"+i,user:"Other fixture request",assistant:"Fixture response"}:{kind:"session",id:"event:"+i};
  view=(await fn(env,store,event,0,opts)).view;
 }
 const elapsed=performance.now()-began,s=data.get(RUNTIME_KEY);
 return {msPerEvent:elapsed/events,stateBytes:Buffer.byteLength(JSON.stringify(s)),backgroundCalls,forecast:view?.anticipation?.metrics??null,core:view?.continuousCore?.metrics??null,receiptCount:s.continuousCore?.receipts?.length??0,revision:view.revision};
}
await run(old);await run(advanceRuntime);
const samples=[[],[]],results=[];for(let i=0;i<7;i++)for(const j of i%2?[1,0]:[0,1]){const r=await run(j?advanceRuntime:old);samples[j].push(r.msPerEvent);results[j]=r;}
const median=a=>a.sort((x,y)=>x-y)[3];
const a=median(samples[0]),b=median(samples[1]);
console.log(JSON.stringify({scope:"Actual local runtime wall clock, seven repeats, synthetic 20-day request sequence; provider calls mocked, no live iPhone or network latency",eventsPerRun:events,v27:{...results[0],msPerEvent:+a.toFixed(4)},v28:{...results[1],msPerEvent:+b.toFixed(4)},deltaMs:+(b-a).toFixed(4),deltaPercent:+((b/a-1)*100).toFixed(2)},null,2));
