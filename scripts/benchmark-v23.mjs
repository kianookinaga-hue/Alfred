// V22 vs V23, actual CPU wall-clock and measured isolated mock I/O.
// Run from repo root: node scripts/benchmark-v23.mjs /path/to/v22/sources
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";
import {relevantFacts,prepareTurn} from "../alfred-core.mjs";
import {liveSnapshot} from "../live-awareness.js";
import {advanceRuntime} from "../persistent-runtime.js";
import {readNotificationHistory} from "../notification-memory.js";
const dir=process.argv[2];if(!dir)throw Error("Supply baseline source directory");
const old=async name=>import("data:text/javascript;base64,"+Buffer.from(readFileSync(resolve(dir,name),"utf8").replace(/from "(\.\/[^"]+)"/g,(_,p)=>'from "'+pathToFileURL(resolve(p)).href+'"')).toString("base64"));
const v22=await old("alfred-core.mjs"),oldLive=await old("live-awareness.js"),oldRuntime=await old("persistent-runtime.js"),oldNotifications=await old("notification-memory.js");
const now=Date.parse("2026-12-31T20:00:00Z");
const facts=Array.from({length:150},(_,i)=>"Project memory "+i+" "+(i%3?"Alfred voice performance":"Batcomputer system testing")+" "+("relevant project details ".repeat(5)));
const rows=Array.from({length:500},(_,i)=>({kind:i%4===0?"task":"event",done:i%19===0,title:"Saved organizer record "+i,date:"2026-12-31",time:String(10+(i%12)).padStart(2,"0")+":"+String(i%60).padStart(2,"0")}));
const check=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("Baseline output differs");};
const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
const report=(scope,a,b,other={})=>({scope,v22Ms:+a.toFixed(4),v23Ms:+b.toFixed(4),speedup:+(a/b).toFixed(2),...other});
function cpu(label,a,b,n=500){
 check(a(),b());for(let i=0;i<50;i++){a();b();}
 const samples=[[],[]];
 for(let i=0;i<7;i++)for(const j of i%2?[1,0]:[0,1]){const start=performance.now();for(let k=0;k<n;k++)(j?b:a)();samples[j].push((performance.now()-start)/n);}
 return report(label,median(samples[0]),median(samples[1]));
}
const delay=()=>new Promise(r=>setTimeout(r,15));
async function io(label,a,b){
 const samples=[[],[]];let previous,next;
 for(let i=0;i<5;i++)for(const j of i%2?[1,0]:[0,1]){const start=performance.now(),value=await (j?b:a)();samples[j].push(performance.now()-start);if(j)next=value;else previous=value;}
 return report(label,median(samples[0]),median(samples[1]),{v22:previous,v23:next,simulatedStorageDelayMs:15});
}
const opts={now,clientHistory:[{role:"assistant",content:"current device history"}]};
async function prepare(fn){
 let reads=0;const m={get:async k=>{reads++;await delay();return k==="alfred-profile-v2"?{version:2,facts}:null;}};
 const t=await fn(m,"Alfred project",opts);check(t.history,opts.clientHistory);return {reads};
}
async function runtime(fn){
 const map=new Map();let reads=0;
 const get=async k=>{reads++;await delay();return map.get(k)??null;};
 const store={get,put:async(k,v)=>map.set(k,v),transaction:fn=>fn(store)};
 const env={MEMORY:{get,put:async()=>{}}};
 const r=await fn(env,store,{kind:"session",id:"sample"},0,{clock:()=>now,security:async()=>({revokedBefore:0})});
 if(r.view.world.desktop.state!=="unknown")throw Error("Runtime mismatch");return {reads};
}
async function notifications(fn,newVersion){
 let hops=0;
 const env={INCIDENT_CONTROL:{getByName:()=>({fetch:async()=>{hops++;await delay();return Response.json({revokedBefore:7})}})},PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:async()=>{hops++;await delay();hops++;await delay();return Response.json({history:{version:1,records:[]}})}})}};
 if(!await fn(env,newVersion?7:undefined))throw Error("History unavailable");return {hops};
}
console.log(JSON.stringify({actualCPU:[
 cpu("150 facts, matching query",()=>v22.relevantFacts(facts,"Alfred project performance"),()=>relevantFacts(facts,"Alfred project performance")),
 cpu("150 facts, short query",()=>v22.relevantFacts(facts,"hi"),()=>relevantFacts(facts,"hi")),
 cpu("500-row live organizer snapshot",()=>oldLive.liveSnapshot(rows,null,now),()=>liveSnapshot(rows,null,now))
],isolatedIO:[
 await io("conversation context prep",()=>prepare(v22.prepareTurn),()=>prepare(prepareTurn)),
 await io("runtime evidence and transaction",()=>runtime(oldRuntime.advanceRuntime),()=>runtime(advanceRuntime)),
 await io("notification context security round trips",()=>notifications(oldNotifications.readNotificationHistory,false),()=>notifications(readNotificationHistory,true))
],limitations:"Actual Node CPU and isolated wall-clock with artificial 15ms I/O. Not live Cloudflare, model inference, iPhone, or speech latency."},null,2));
