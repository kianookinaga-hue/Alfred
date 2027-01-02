import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {resolve} from "node:path";
const qa="synthetic-production-compatibility",origin="https://alfred.kianookinaga.workers.dev",requests=[];
const mf=new Miniflare(convertV4MiniflareOptions({unsafeTriggerHandlers:true,workers:[{name:"alfred-production-qa",modules:true,scriptPath:resolve(".release/worker.js"),compatibilityDate:"2026-12-02",
 bindings:{DIAGNOSTIC_KEY:qa,ELEVENLABS_API_KEY:qa,GEMINI_API_KEY:qa,ALFRED_PRODUCTION_RELEASE:"v44.1"},
 kvNamespaces:{MEMORY:"production-qa-memory"},durableObjects:Object.fromEntries(["SPEECH_BRIDGE:SpeechBridge","JOURNAL_STORE:JournalStore","INCIDENT_CONTROL:IncidentControl","PUSH_CENTER:PushCenter"].map(v=>{const [binding,className]=v.split(":");return [binding,{className,useSQLite:true}]})),
 ratelimits:{OWNER_ATTEMPTS:{namespace_id:"1002",simple:{limit:100,period:60}}},serviceBindings:{ASSETS:async req=>{const p=new URL(req.url).pathname;return new Response(await readFile(resolve(".public",p==="/"?"index.html":p.slice(1))))}},
 outboundService:async req=>{const u=new URL(req.url);requests.push(u.hostname+u.pathname);if(u.hostname==="web.push.apple.com")return new Response(null,{status:201});if(u.hostname==="api.elevenlabs.io")return new Response(new Uint8Array(4800),{headers:{"Content-Type":"audio/pcm"}});if(u.hostname==="generativelanguage.googleapis.com")return Response.json({candidates:[{content:{parts:[{text:'{"job":"idle"}'}]}}]});return new Response("QA isolated",{status:503});}
}]}));
let passed=0;
function check(label,value){assert.ok(value,label);passed++;console.log("PASS",label)}
try{
 const kv=await mf.getKVNamespace("MEMORY");
 const rows=[{id:"existing",kind:"task",title:"Existing private production task",date:"",time:"",done:false}];
 await kv.put("alfred-organizer-v1",JSON.stringify(rows));await kv.put("existing-unrelated-memory","retain");
 let r=await mf.dispatchFetch(origin+"/messages/",{redirect:"manual"});check("production Messages owner login enforced",r.status===303&&r.headers.get("Location")==="/unlock?messages=1");
 r=await mf.dispatchFetch(origin+"/api/messages",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:'{"action":"list"}',redirect:"manual"});check("unsigned message API denied",!r.ok);
 r=await mf.dispatchFetch(origin+"/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:qa,messages:"2"}),redirect:"manual"});
 check("production notification login redirects to original history",r.status===303&&r.headers.get("Location")==="/messages/?history=1");
 const cookie=r.headers.get("Set-Cookie").split(";")[0],post=(p,b,headers={})=>mf.dispatchFetch(origin+p,{method:"POST",headers:{Origin:origin,Cookie:cookie,"Content-Type":"application/json",...headers},body:JSON.stringify(b),redirect:"manual"});
 r=await mf.dispatchFetch(origin+"/",{headers:{Cookie:cookie}});check("original authenticated voice UI retains portrait and waveform",r.ok&&(await r.text()).includes("live-wave-canvas"));
 r=await mf.dispatchFetch(origin+"/messages/",{headers:{Cookie:cookie}});check("authenticated production Messages UI loads",r.ok&&(await r.text()).includes("messages-bootstrap"));
 r=await mf.dispatchFetch(origin+"/messages/sw.js");check("production Messages service worker stays same-origin",r.ok&&(await r.text()).includes("openWindow('/messages/?history=1')"));
 r=await post("/api/alfred",{message:"send me a notification"});check("production voice route honestly handles missing subscription",(await r.json()).reply.includes("no Alfred Messages notification device"));
 const keys=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]),b64=x=>Buffer.from(x).toString("base64url");
 const subscription={endpoint:"https://web.push.apple.com/production-qa",keys:{p256dh:b64(await crypto.subtle.exportKey("raw",keys.publicKey)),auth:b64(crypto.getRandomValues(new Uint8Array(16)))}};
 r=await post("/api/messages-notifications",{action:"enable",subscription});check("production owner registers separate Messages subscription",r.ok);
 r=await post("/api/messages-notifications",{action:"notification-command",subscription});check("production direct internal notification call blocked",r.status===400);
 r=await post("/api/messages",{action:"send",id:crypto.randomUUID(),text:"Send me a notification now"},{Origin:"https://other.invalid"});check("production foreign origin message mutation rejected",r.status===403);
 r=await post("/api/messages",{action:"send",id:crypto.randomUUID(),text:"Can you send me a notification now?"});const result=await r.json();
 check("production conversational push provider accepted",r.ok&&/provider accepted/.test(result.rows.at(-1).text)&&requests.includes("web.push.apple.com/production-qa"));
 check("actual message recorded in production-shaped persistent conversation",result.rows.some(x=>x.text==="Sir, our messages are coming through."&&x.kind==="proactive"));
 r=await post("/api/alfred",{message:"send me a notification in ten minutes to review my schedule"});const reply=(await r.json()).reply;
 check("production explicitly scheduled notification queued",/Queued.*review my schedule/.test(reply));
 r=await post("/api/alfred",{message:"cancel reminder "+reply.match(/Reminder (\d+)/)[1]});check("production scheduled notification cancel works",/Cancelled/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"care reminder hydration now"});check("production owner-configured care schedule works",/Scheduled care reminder/.test((await r.json()).reply));
 const ns=await mf.getDurableObjectNamespace("PUSH_CENTER"),obj=ns.get(ns.idFromName("owner"));
 const internal=body=>obj.fetch("https://push.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 r=await internal({action:"unified-pulse",app:"alfred",epoch:0,event:{kind:"pulse",id:"v41:pulse:123"}});check("test-only cognitive pulse cannot run on production",r.status===403);
 r=await post("/api/organizer",{action:"task-state",id:"existing",done:true});check("test-only task mutation remains disabled on production",r.status===400);
 r=await internal({action:"scheduled",now:Date.now(),reportCount:0,epoch:0});check("production existing cron accepts review and care scheduling",r.ok);
 r=await post("/api/messages",{action:"list"});const data=await r.json();
 const hour=new Date(Date.now()-36000000).getUTCHours();check("production routine care respects quiet hours",hour>=8&&hour<21?data.rows.some(x=>x.kind==="proactive"&&x.text.includes("hydration reminder")):!data.rows.some(x=>x.kind==="proactive"&&x.text.includes("hydration reminder")));
 assert.deepEqual(await kv.get("alfred-organizer-v1","json"),rows);check("production care and cognition left existing organizer and unrelated memory unchanged",await kv.get("existing-unrelated-memory")==="retain");
 r=await post("/api/voice?stream=1",{text:"Synthetic QA only"});check("production voice transport still uses preserved provider binding",r.ok&&(await r.arrayBuffer()).byteLength===4800);
 check("production-shaped outbound providers isolated",requests.every(x=>["web.push.apple.com","api.elevenlabs.io","generativelanguage.googleapis.com","api.crossref.org","api.weather.gov"].includes(x.split("/")[0])));
 console.log("PRODUCTION COMPATIBILITY PASSED",passed,"checks");
}finally{await mf.dispose()}
