// Actual Worker wall-clock benchmark with isolated synthetic model and service.
// No owner data, paid calls, network latency or physical iPhone audio.
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {mkdtempSync,copyFileSync,writeFileSync,rmSync} from "node:fs";
import {resolve} from "node:path";
import {performance} from "node:perf_hooks";
const baseline=process.argv[2];if(!baseline)throw Error("Pass V47.2 bundled worker path");
const origin="https://alfred-benchmark.invalid",key="synthetic-benchmark-key";
async function run(path){
 const dir=mkdtempSync(resolve(".release/v48-benchmark-"));
 copyFileSync(path,dir+"/worker.js");
 writeFileSync(dir+"/wrapper.js",`import base from "./worker.js";export * from "./worker.js";let calls=0;export default {async fetch(r,e,c){if(new URL(r.url).pathname==="/fixture-count")return Response.json({calls});return base.fetch(r,{...e,AI:{run:async()=>{calls++;return {response:{op:"apps"}}}}},c)}};`);
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"bench",modules:[{type:"ESModule",path:dir+"/wrapper.js"},{type:"ESModule",path:dir+"/worker.js"}],modulesRoot:dir,compatibilityDate:"2026-12-02",bindings:{DIAGNOSTIC_KEY:key},kvNamespaces:{MEMORY:"bench"},durableObjects:Object.fromEntries(["SPEECH_BRIDGE:SpeechBridge","JOURNAL_STORE:JournalStore","INCIDENT_CONTROL:IncidentControl","PUSH_CENTER:PushCenter"].map(v=>{const [binding,className]=v.split(":");return [binding,{className,useSQLite:true}]})),ratelimits:{OWNER_ATTEMPTS:{namespace_id:"1003",simple:{limit:100,period:60}}},serviceBindings:{ASSETS:()=>new Response("unused"),BATCOMPUTER_CORE:async req=>{const path=new URL(req.url).pathname,b=req.method==="POST"?await req.json():null;return Response.json(path==="/api/batcomputer"&&b?.action==="status"?{online:true,lastSync:Date.now(),openApps:[]}:path==="/api/shared-library"?{files:[]}:{entries:[]})}}}]}));
 try{
  const r=await mf.dispatchFetch(origin+"/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key}),redirect:"manual"});
  const cookie=r.headers.get("Set-Cookie").split(";")[0],times=[];
  for(let i=0;i<18;i++){
   const t=performance.now(),response=await mf.dispatchFetch(origin+"/api/alfred",{method:"POST",headers:{Origin:origin,Cookie:cookie,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({message:"Tell me which of my apps are connected",stream:true,speechPipeline:true})});
   const reader=response.body.getReader(),first=await reader.read(),ms=performance.now()-t;let body=new TextDecoder().decode(first.value);
   while(true){const x=await reader.read();if(x.done)break;body+=new TextDecoder().decode(x.value);}
   if(!response.ok||!body.includes("BatCalendar: verified")||!body.includes("speechReady"))throw Error("Unexpected result: "+body);
   if(i>=3)times.push(ms);
  }
  const {calls}=await (await mf.dispatchFetch(origin+"/fixture-count")).json();times.sort((a,b)=>a-b);
  return {p50FirstFrameMs:+times[7].toFixed(2),p95FirstFrameMs:+times[14].toFixed(2),selectorCalls:calls};
 }finally{await mf.dispose();rmSync(dir,{recursive:true,force:true});}
}
const before=await run(baseline),after=await run(".release/worker.js");
if(before.selectorCalls!==18||after.selectorCalls!==0)throw Error("Fast-path provider call regression");
console.log(JSON.stringify({scope:"15 warm real local Worker requests per version, mock model and remote services, not inference or iPhone audio",before,after},null,2));
