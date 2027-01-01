// Actual local Workers runtime against exact V31.1 and V32 bundles. Mocked
// provider responses, no external API/network requests and no owner data.
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {mkdtempSync,copyFileSync,rmSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {resolve} from "node:path";


const baseline=process.argv[2];
if(!baseline)throw Error("Usage: node scripts/benchmark-v32.mjs /path/to/V31.1/worker.js");
const origin="https://alfred-benchmark.invalid",key="local-only-synthetic-benchmark";
const median=a=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];
const round=x=>+x.toFixed(3);
async function run(path,name){
 let providerCalls=0,bytes=0;
 const dir=mkdtempSync(resolve(".release/benchmark-")),bundle=resolve(dir,"worker.js");copyFileSync(resolve(path),bundle);
 const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name,modules:true,scriptPath:bundle,compatibilityDate:"2026-12-02",
  bindings:{DIAGNOSTIC_KEY:key,GEMINI_API_KEY:key,GEMINI_CONVERSATION_MODEL:"gemini-2.5-flash-lite"},
  kvNamespaces:{MEMORY:name+"-memory"},durableObjects:Object.fromEntries(["SPEECH_BRIDGE:SpeechBridge","JOURNAL_STORE:JournalStore","INCIDENT_CONTROL:IncidentControl","PUSH_CENTER:PushCenter"].map(x=>{const [binding,className]=x.split(":");return [binding,{className,useSQLite:true}]})),
  ratelimits:{OWNER_ATTEMPTS:{namespace_id:"1003",simple:{limit:100,period:60}}},serviceBindings:{ASSETS:()=>new Response("not used")},
  outboundService:async req=>{const url=new URL(req.url);if(url.hostname!=="generativelanguage.googleapis.com")return new Response("Unexpected provider blocked",{status:503});providerCalls++;const body=await req.text();bytes+=Buffer.byteLength(body);return new Response('data: {"candidates":[{"content":{"parts":[{"text":"A synthetic response. "}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"Complete."}]}}]}\n\n',{headers:{"Content-Type":"text/event-stream"}});}
 }]}));
 try{
  const kv=await mf.getKVNamespace("MEMORY"),now=Date.now();
  await Promise.all(Object.entries({"alfred-profile-v2":{version:2,facts:["I prefer dark interfaces"],clearedAt:0},"alfred-organizer-v1":Array.from({length:100},(_,i)=>({kind:"task",done:false,title:"Fixture task "+i,date:"2026-12-31",time:""})),"alfred-runtime-mirror-v1":{workspaceEpoch:0,observedAt:now,world:{diagnostics:{state:"passed"}},voice:{recent:[]}},"alfred-duty-report-v1":{reviewedAt:now,pendingCount:100}}).map(([k,v])=>kv.put(k,JSON.stringify(v))));
  const bulk=await kv.get(["alfred-profile-v2","alfred-organizer-v1"],"json");if(!(bulk instanceof Map)||bulk.size!==2)throw Error("Local native KV multi-get unavailable");
  const results={social:[],reasoning:[],clock:[]};
  const call=async(message)=>{
   const start=performance.now();
   const response=await mf.dispatchFetch(origin+"/api/alfred",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({message,stream:true,speechTiming:true,speechPipeline:true,history:[{role:"user",content:"Earlier question"},{role:"assistant",content:"Earlier answer"}]})});
   if(!response.ok)throw Error("HTTP "+response.status+" "+await response.text());
   const reader=response.body.getReader(),decoder=new TextDecoder();let pending="",first=null,context=null,providerOpen=null,providerFirst=null,promptBytes=null,doneFrame=false,reply="";
   for(;;){const {value,done}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});const lines=pending.split("\n");pending=lines.pop();
    for(const line of lines){if(!line.startsWith("data: "))continue;const raw=line.slice(6);if(raw==="[DONE]"){doneFrame=true;continue;}const x=JSON.parse(raw);if(x.timing){context=x.timing.contextMs;providerOpen=x.timing.providerOpenMs;providerFirst=x.timing.providerFirstTextMs??providerFirst;promptBytes=x.timing.promptBytes??promptBytes;}if(x.response){first??=performance.now()-start;reply+=x.response;}}
   }
   if(!doneFrame||first===null)throw Error("Incomplete fixture reply");
   return {first,context,providerOpen,providerFirst,promptBytes,total:performance.now()-start,reply};
  };
  for(let i=0;i<3;i++){await call("Hello");await call("Explain a simple sorting algorithm");await call("What time is it?");}
  providerCalls=0;bytes=0;
  for(let i=0;i<15;i++){
   results.social.push(await call("Hello"));results.reasoning.push(await call("Explain a simple sorting algorithm"));results.clock.push(await call("What time is it?"));
  }
  const summarize=values=>({firstTextMs:round(median(values.map(x=>x.first))),contextMs:values.every(x=>x.context!==null)?round(median(values.map(x=>x.context))):null,providerOpenMs:values.every(x=>x.providerOpen!==null)?round(median(values.map(x=>x.providerOpen))):null,providerFirstTextMs:values.every(x=>x.providerFirst!==null)?round(median(values.map(x=>x.providerFirst))):null,promptBytes:values.every(x=>x.promptBytes!==null)?round(median(values.map(x=>x.promptBytes))):null,totalMs:round(median(values.map(x=>x.total)))});
  // Exercise actual authenticated runtime events through the local DO.
  const eventTimes=[];let view=null;
  for(let i=0;i<18;i++){
   const started=performance.now();
   const r=await mf.dispatchFetch(origin+"/api/runtime-event",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({kind:"session",id:"benchmark-session:"+i})});
   const x=await r.json();if(!r.ok||!x.view?.continuousCore)throw Error("Runtime fixture event failed");
   view=x.view;if(i>=3)eventTimes.push(performance.now()-started);
  }
  return {providerCalls,providerInputBytes:bytes,social:summarize(results.social),reasoning:summarize(results.reasoning),clock:summarize(results.clock),runtimeEventMs:round(median(eventTimes)),runtimeCore:view.continuousCore.metrics};
 }finally{await mf.dispose();rmSync(dir,{recursive:true,force:true});}
}
const before=await run(baseline,"v311-benchmark"),after=await run(".release/worker.js","v32-benchmark");
if(before.providerCalls!==after.providerCalls||after.providerCalls!==30)throw Error("Provider call count changed");
if(!(after.social.promptBytes<before.social.promptBytes)||after.reasoning.promptBytes!==before.reasoning.promptBytes)throw Error("Unexpected prompt scope");
console.log(JSON.stringify({scope:"Measured actual local Worker wall clock, 15 warmed requests per scenario per build. Provider mocked; not live inference or iPhone latency.",v311:before,v32:after},null,2));
