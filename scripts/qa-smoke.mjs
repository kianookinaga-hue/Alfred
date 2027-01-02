import {exerciseMessagesClient} from "./messages-client-qa.mjs";
import { Miniflare,convertV4MiniflareOptions } from "miniflare";
import { readFile,writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import {resolve} from "node:path";
const qa="synthetic-local-qa-only",origin="https://alfred-qa.invalid";
const withAI=process.argv.includes("--workspace-ai");
const noModel=withAI||process.argv.includes("--workspace-no-model");
if(withAI)await writeFile(".release/qa-ai-wrapper.js",`import base from "./worker.js";export * from "./worker.js";
const ai={run:async(model,options)=>{if(model!=="@cf/meta/llama-3.1-8b-instruct-fp8-fast")throw Error("Unexpected model");const q=JSON.parse(options.messages.at(-1).content).current;
 const choices={"Could you see which of my applications are connected?":{op:"apps"},"Would you mind finding out what still needs doing in my task list?":{op:"test_tasks"},"Put Synthetic audit on my tasks, please.":{op:"create_task",target:"Synthetic audit"},"Can you delete my files?":{op:"exec",target:"files"}};
 return {response:choices[q]||{op:"clarify"}};}};
export default {fetch:(request,env,ctx)=>base.fetch(request,{...env,AI:ai},ctx)};`);
const requests=[],liveBridgeRequests=[];
const mf=new Miniflare(convertV4MiniflareOptions({unsafeTriggerHandlers:true,workers:[{name:"alfred-qa",
 ...(withAI?{modules:[{type:"ESModule",path:resolve(".release/qa-ai-wrapper.js")},{type:"ESModule",path:resolve(".release/worker.js")}],modulesRoot:resolve(".release")}:{modules:true,scriptPath:resolve(".release/worker.js")}),compatibilityDate:"2026-12-02",
 bindings:noModel?{DIAGNOSTIC_KEY:qa}:{DIAGNOSTIC_KEY:qa,ELEVENLABS_API_KEY:qa,GEMINI_API_KEY:qa},
 kvNamespaces:{MEMORY:"qa-memory"},
 durableObjects:Object.fromEntries(["SPEECH_BRIDGE:SpeechBridge","JOURNAL_STORE:JournalStore","INCIDENT_CONTROL:IncidentControl","PUSH_CENTER:PushCenter"].map(v=>{const [binding,className]=v.split(":");return [binding,{className,useSQLite:true}]})),
 ratelimits:{OWNER_ATTEMPTS:{namespace_id:"1002",simple:{limit:100,period:60}}},
 serviceBindings:{BATCOMPUTER_CORE:async req=>{
 const path=new URL(req.url).pathname,body=req.method==="POST"?await req.json():null;
 liveBridgeRequests.push({path,body});
 assert.equal(req.headers.get("Authorization"),null);
 assert.equal(req.headers.get("Cookie"),null);
 if(path==="/api/batcomputer"&&body?.action==="status")return Response.json({online:true,lastSync:Date.now(),openApps:["files"],build:"Batcomputer OS"});
 if(path==="/api/batcomputer"&&body?.action==="notes")return Response.json({notes:[{title:"Synthetic live note",content:"Not sent to model"}],synced:true});
 if(path==="/api/batcomputer"&&body?.action==="files")return Response.json({files:[{name:"live-file.txt"}],synced:true});
 if(path==="/api/organizer"&&body?.action==="list")return Response.json({entries:[{title:"Synthetic live calendar event",done:false}]});
 if(path==="/api/shared-library"&&req.method==="GET")return Response.json({files:[{name:"synthetic-shared.jpg"}]});
 if(path==="/internal/honolulu-archive"&&body?.action==="honolulu-list")return Response.json({entries:[{title:"Synthetic published entry"}]});
 throw Error("V35 attempted non-read remote operation: "+path);
 },ASSETS:async req=>{const path=new URL(req.url).pathname;return new Response(await readFile(resolve(".public",path==="/"?"index.html":path.slice(1))),{headers:{"Content-Type":"text/html"}})}},
 outboundService:async req=>{
   const url=new URL(req.url);requests.push({host:url.hostname,path:url.pathname});
   if(url.hostname==="web.push.apple.com")return new Response(null,{status:url.pathname.endsWith("failure")?503:201});
   if(url.hostname==="api.elevenlabs.io")return new Response(new Uint8Array(4800),{headers:{"Content-Type":"audio/pcm"}});
   if(url.hostname==="generativelanguage.googleapis.com"){
     if(url.pathname.endsWith("/models"))return Response.json({models:[{name:"models/gemini-2.5-flash-lite",supportedGenerationMethods:["generateContent"]}]});
     if(url.pathname.includes(":streamGenerateContent"))return new Response('data: {"candidates":[{"content":{"parts":[{"text":"The system is ready. "}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"Right away."}]}}]}\n\n',{headers:{"Content-Type":"text/event-stream"}});
     return Response.json({candidates:[{content:{parts:[{text:"Synthetic audio transcript"}]}}]});
   }
   if(url.hostname==="api.crossref.org"&&url.pathname==="/works"){
     assert.ok(["spoken dialogue systems turn taking speech recognition interruption","long term memory retrieval conversational agents evaluation","metacognition attention cognitive architectures empirical evaluation","event driven architecture distributed systems reliability fault tolerance","accessible human computer interaction voice interfaces assistive technology"].includes(url.searchParams.get("query.bibliographic")),"Only bounded public research terms may leave the runtime");
     return Response.json({message:{items:[]}});
   }
   return new Response("QA blocked unexpected external request",{status:503});
 }
}]}));
let passed=0;
function check(name,value){assert.ok(value,name);passed++;console.log("PASS",name);}
const makeSub=async suffix=>{
 const keys=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const b64=x=>Buffer.from(x).toString("base64url");
 return {endpoint:"https://web.push.apple.com/"+suffix,keys:{p256dh:b64(await crypto.subtle.exportKey("raw",keys.publicKey)),auth:b64(crypto.getRandomValues(new Uint8Array(16)))}};
};
try{
 let r=await mf.dispatchFetch(origin+"/api/alfred",{method:"POST",headers:{Origin:origin},body:JSON.stringify({message:"What's your last notification?"}),redirect:"manual"});
 check("unauthenticated intelligence rejected",r.status===401);
 r=await mf.dispatchFetch(origin+"/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:qa}),redirect:"manual"});
 check("signed owner session issued",r.status===303&&r.headers.get("Set-Cookie")?.includes("HttpOnly"));
 const cookie=r.headers.get("Set-Cookie").split(";")[0];
 const post=(path,body)=>mf.dispatchFetch(origin+path,{method:"POST",headers:{Origin:origin,Cookie:cookie,Authorization:"Bearer "+qa,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"manual"});
 if(noModel){
  const kv=await mf.getKVNamespace("MEMORY");
  await kv.put("alfred-organizer-v1",JSON.stringify([{id:"qa-task",title:"Synthetic pending task",kind:"task",date:"",time:"",done:false},{id:"qa-event",kind:"event",title:"Unrelated event",date:"2099-01-01",time:"",done:false}]));
  for(const [message,re] of [
   ["Alfred, review my apps",/BatCalendar: verified read-only organizer.*BatVision: verified explicitly shared files.*Drifter Log: verified published archive/],
   ["What tasks do you have?",/No saved task plans/],
   ["Check the Batcomputer",/live Batcomputer service is reachable/i],
   ["What tasks do I have?",/Synthetic pending task/],
   ["Do task review my day",/completed.*live BatCalendar.*records verified/],
   ["Alfred, what tasks do you have?",/Plan [a-f0-9]{12}/]
  ]){
   r=await post("/api/alfred",{message});const body=await r.json();
   check("V47.1 no-model conversational route: "+message,r.ok&&re.test(body.reply));
   check("V47.1 no generic workspace unavailable: "+message,!body.reply.includes("Workspace intelligence is unavailable."));
  }
  for(const message of ["The back computer","Can you access my Batcomputer?","You said you have no access to the Batcomputer whatsoever","Why can't you access the Batcomputer?"]){
   r=await post("/api/alfred",{message});
   check("V50.1 voice transcription/access recovery: "+message,r.ok&&/live Batcomputer service is reachable/i.test((await r.json()).reply));
  }
  r=await post("/api/messages",{action:"send",id:crypto.randomUUID(),text:"Can you actually access the Batcomputer?"});
  check("V50.1 Messages access query obtains verified status",r.ok&&/live Batcomputer service is reachable/i.test((await r.json()).rows?.at(-1)?.text));
  r=await post("/api/chat",{message:"Do you have any access to the Batcomputer whatsoever?"});
  check("V50.1 legacy chat gets live status",r.ok&&/live Batcomputer service is reachable/i.test((await r.json()).response));
    r=await post("/api/intent",{text:"Check the Batcomputer"});
  check("V47.1 no-model intent route verifies status",r.ok&&/live Batcomputer service is reachable/i.test((await r.json()).reply));
  r=await post("/api/alfred",{message:"Alfred, review my apps",stream:true,speechPipeline:true});
  check("V47.1 voice path returns speech-ready verified app report",r.ok&&(await r.text()).includes("speechReady"));
  r=await post("/api/messages",{action:"send",id:crypto.randomUUID(),text:"What tasks do you have?"});
  const msg=await r.json();check("V47.1 private Messages receives verified task plan reply",r.ok&&/Plan [a-f0-9]{12}/.test(msg.rows?.at(-1)?.text));
  const prior=JSON.stringify(await kv.get("alfred-organizer-v1","json"));
  r=await post("/api/alfred",{message:"Fix the task I mentioned"});
  check("V47.1 ambiguous action requests clarification without changing the organizer",r.ok&&/Nothing was changed/i.test((await r.json()).reply)&&JSON.stringify(await kv.get("alfred-organizer-v1","json"))===prior);
  check("V47.1 no Gemini or paid voice provider calls",requests.every(x=>!["generativelanguage.googleapis.com","api.elevenlabs.io"].includes(x.host)));
  if(withAI){
   r=await post("/api/alfred",{message:"Could you see which of my applications are connected?"});
   check("V47.2 paraphrased app query executes real service bridge",r.ok&&/BatCalendar: verified/.test((await r.json()).reply));
   r=await post("/api/alfred",{message:"Would you mind finding out what still needs doing in my task list?"});
   check("V47.2 paraphrased tasks read actual test organizer",r.ok&&/Synthetic pending task/.test((await r.json()).reply));
   r=await post("/api/alfred",{message:"Put Synthetic audit on my tasks, please."});
   const body=await r.json(),id=body.reply?.match(/confirm workspace action ([a-f0-9]{8})/)?.[1];
   check("V47.2 model write remains pending until owner confirms",r.ok&&!!id&&!(await kv.get("alfred-organizer-v1","json")).some(x=>x.title==="Synthetic audit"));
   r=await post("/api/alfred",{message:"confirm workspace action "+id});
   check("V47.2 owner confirmed write has actual stored result",r.ok&&/Saved Synthetic audit/.test((await r.json()).reply)&&(await kv.get("alfred-organizer-v1","json")).filter(x=>x.title==="Synthetic audit").length===1);
   r=await post("/api/alfred",{message:"confirm workspace action "+id});
   check("V47.2 replay cannot duplicate write",r.ok&&/No matching pending/.test((await r.json()).reply)&&(await kv.get("alfred-organizer-v1","json")).filter(x=>x.title==="Synthetic audit").length===1);
   r=await post("/api/alfred",{message:"Can you delete my files?"});
   check("V47.2 unrecognized model operation not executed",r.ok&&/Nothing was changed/.test((await r.json()).reply));
   r=await post("/api/notifications",{action:"workspace-ai-proposal"});
   check("V47.2 public push API cannot forge proposal",r.status===400);
  }
  r=await post("/api/alfred",{message:"Tell me which of my apps are connected",stream:true,speechPipeline:true});
  check("V48 fast natural read returns verified apps without model",r.ok&&/BatCalendar: verified/.test(await r.text()));
  r=await post("/api/alfred",{message:"Do task: review my day"});
  check("V48 saved read-only plan reports actual pending task titles",r.ok&&/Synthetic pending task/.test((await r.json()).reply));
  console.log(withAI?"WORKSPACE AI INTEGRATION PASSED":"NO-MODEL WORKSPACE SMOKE PASSED",passed,"checks");
 }else{
 r=await post("/api/runtime-event",{kind:"turn",id:"qa-v32-latency",user:"Good morning",assistant:"Good morning, sir.",durationMs:1800,voiceTiming:{firstScheduledMs:650,firstVoicedEstimateMs:710,recognitionMs:200,endpointSource:"speechend",ignored:"not a timing"}});
 const measured=await r.json(),mirror=await (await mf.getKVNamespace("MEMORY")).get("alfred-runtime-mirror-v1","json");
 check("actual private runtime receipt carries only bounded V32 latency stages",r.ok&&measured.view?.voice?.lastTiming?.firstScheduledMs===650&&mirror?.voice?.lastTiming?.firstVoicedEstimateMs===710&&!Object.hasOwn(mirror.voice.lastTiming,"ignored"));
 r=await mf.dispatchFetch(origin+"/",{headers:{Cookie:cookie}});
 check("authenticated UI serves real deployed HTML",r.status===200&&(await r.text()).includes("Alfred"));
 r=await mf.dispatchFetch(origin+"/?native=1",{headers:{Cookie:cookie}});
 check("signed native hearing mode serves original UI with native adapter",r.ok&&(await r.text()).includes("native-hearing.js"));
 r=await mf.dispatchFetch(origin+"/?native=1&apple=1",{redirect:"manual"});
 check("Apple system speech route requires owner authentication",!r.ok);
 r=await mf.dispatchFetch(origin+"/?native=1&apple=1",{headers:{Cookie:cookie}});
 const appleHTML=await r.text();
 check("authenticated Apple system speech route includes explicit opt-in and processing notice",r.ok&&appleHTML.includes('id="apple-speech-consent"')&&appleHTML.includes("offline recognition is not guaranteed"));
 check("V50 authenticated voice page activates continuous recovery and versioned streaming assets",appleHTML.includes("continuousRecovery:true,fastBarge:true")&&appleHTML.includes("native-hearing.js?v=50")&&appleHTML.includes("speech-queue.js?v=50"));
 for(const [path,marker] of [["/native-hearing.js?v=50","fastBarge"],["/speech-queue.js?v=50","continuousClauses"],["/pocket-voice-core.js?v=50","cachedPCM"],["/signature.js?v=50","const cached=new Map()"]]){
  const a=await mf.dispatchFetch(origin+path,{headers:{Cookie:cookie}});
  check("V50 authenticated streaming asset "+path,a.ok&&(await a.text()).includes(marker));
 }
 check("V34 authenticated voice page contains actual waveform canvas and state controls",appleHTML.includes('id="live-wave-canvas"')&&appleHTML.includes('id="live-mic-meter"')&&appleHTML.includes('live-interface.css?v=2'));
 for(const [path,marker] of [["/live-interface.js","AlfredLiveInterface={waveform"],["/live-interface.css",".live-ring"]]){
  const denied=await mf.dispatchFetch(origin+path,{redirect:"manual"});
  check("V34 visual asset remains private "+path,!denied.ok||!(await denied.text()).includes(marker));
  const allowed=await mf.dispatchFetch(origin+path,{headers:{Cookie:cookie}});
  check("V34 authenticated visual asset served "+path,allowed.ok&&(await allowed.text()).includes(marker));
 }
 check("V34.1 original portrait precedes the waveform",appleHTML.includes('class="live-portrait-photo" src="./IMG_5336.jpeg"')&&appleHTML.indexOf('class="live-portrait-photo"')<appleHTML.indexOf('id="live-wave-canvas"'));
 r=await mf.dispatchFetch(origin+"/IMG_5336.jpeg",{redirect:"manual"});
 check("V34.1 original portrait remains private",!r.ok);
 r=await mf.dispatchFetch(origin+"/IMG_5336.jpeg",{headers:{Cookie:cookie}});
 check("V34.1 authenticated portrait serves the exact original JPEG",r.ok&&Buffer.from(await r.arrayBuffer()).equals(await readFile("IMG_5336.jpeg")));
 r=await mf.dispatchFetch(origin+"/native-hearing.js",{redirect:"manual"});
 check("native hearing adapter is private",!r.ok||!(await r.text()).includes("AlfredNativeHearing={probe,install,create,"));
 r=await mf.dispatchFetch(origin+"/native-hearing.js",{headers:{Cookie:cookie}});
 check("signed native hearing adapter is delivered",r.ok&&(await r.text()).includes("AlfredNativeHearing={probe,install,create,"));
 for(const authorization of ["Bearer stale-key","Bearer session",null]){
  r=await mf.dispatchFetch(origin+"/api/speaker/status",{method:"POST",headers:{Origin:origin,Cookie:cookie,...(authorization?{Authorization:authorization}:{})},body:"{}"});
  check("signed browser microphone authorization "+(authorization||"cookie only"),r.status===200);
 }
 r=await mf.dispatchFetch(origin+"/api/speaker/status",{method:"POST",headers:{Origin:"https://foreign.invalid",Cookie:cookie},body:"{}"});
 check("foreign origin cannot use signed browser microphone authorization",r.status===401);

 // Actual WebSocket upgrade, cross-origin denial and push notification
 // invalidation with no private data carried on the wire.
 r=await mf.dispatchFetch(origin+"/api/live-events",{headers:{Upgrade:"websocket",Origin:origin},redirect:"manual"});
 check("live event socket rejects unauthenticated upgrade",r.status!==101);
 r=await mf.dispatchFetch(origin+"/api/live-events",{headers:{Upgrade:"websocket",Origin:"https://foreign.invalid",Cookie:cookie},redirect:"manual"});
 check("live event socket rejects foreign origin",r.status!==101);
 r=await mf.dispatchFetch(origin+"/api/live-events",{headers:{Upgrade:"websocket",Origin:origin,Cookie:cookie},redirect:"manual"});
 check("authenticated live event socket upgrades",r.status===101&&r.webSocket);
 const ws=r.webSocket;ws.accept();
 const liveHint=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error("No live event received")),5000);ws.addEventListener("message",event=>{clearTimeout(timeout);resolve(event.data)},{once:true});});
 const eventStart=performance.now();
 r=await post("/api/organizer",{action:"add",entry:{kind:"task",title:"Synthetic live event",date:"",time:""}});
 check("organizer changes emit a private payload-free refresh hint",r.ok&&await liveHint==="refresh");
 console.log("PROFILE synthetic organizer write to event delivery (ms)",Math.round(performance.now()-eventStart));
 ws.close(1000,"QA complete");
 r=await post("/api/alfred",{message:"Remember I prefer dark interfaces"});
 check("shared memory command persists",r.ok&&/saved/.test((await r.json()).reply));
 r=await post("/api/chat",{message:"What do you remember?"});
 check("legacy text path recalls same profile",r.ok&&/dark interfaces/.test((await r.json()).response));
 r=await post("/api/alfred",{message:"Log that I need drawer slides"});
 check("literal voice note is confirmed",r.ok&&/Saved your shared note/.test((await r.json()).reply));
 r=await post("/api/device-action",{message:"Set a timer for 5 minutes"});
 check("restricted iPhone action returns a payload, not a completed claim",r.ok&&(await r.json()).action.seconds===300);
 r=await post("/api/alfred",{message:"Tell me something encouraging.",stream:true});
 const live=await r.text();check("real Worker streams provider sentences to the original voice adapter",r.ok&&live.includes("The system is ready.")&&live.includes("Right away.")&&live.includes("[DONE]"));
 r=await post("/api/alfred",{message:"What time is it?",stream:true,speechPipeline:true});
 const receipt=await r.text();check("confirmed local reply streams speech-ready before DONE",r.ok&&receipt.includes("speechReady")&&receipt.indexOf("speechReady")<receipt.indexOf("[DONE]"));
 const voiceKv=await mf.getKVNamespace("MEMORY");
 for(const [path,key,type] of [["/alfred-05d5.wav","voice-05d5-reference-v1","audio/wav"],["/voice-05d5-samples.json","voice-05d5-samples-v1","application/json"]]){
  await voiceKv.put(key,"synthetic-private-test");
  const anon=await mf.dispatchFetch(origin+path,{redirect:"manual"});
  check("private voice denied without cookie "+path,!anon.ok);
  const signed=await mf.dispatchFetch(origin+path,{headers:{Cookie:cookie}});
  check("private voice accessible to owner "+path,signed.ok&&signed.headers.get("Content-Type")===type&&signed.headers.get("Cache-Control").includes("no-store")&&await signed.text()==="synthetic-private-test");
 }
 r=await post("/api/notifications",{action:"live-refresh"});
 check("notification management cannot emit internal realtime signals",r.status===400);
 r=await mf.dispatchFetch(origin+"/api/live-events",{headers:{Upgrade:"websocket",Origin:origin,Cookie:cookie},redirect:"manual"});
 const pushWs=r.webSocket;pushWs.accept();
 const pushHint=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error("No notification refresh received")),5000);pushWs.addEventListener("message",event=>{clearTimeout(timeout);resolve(event.data)},{once:true});});
 const s=await makeSub("success"),f=await makeSub("failure");
 for(const sub of [s,f]){
  r=await post("/api/notifications",{action:"enable",subscription:sub});
  check("real Durable Object registration "+new URL(sub.endpoint).pathname,r.status===200);
  r=await post("/api/notifications",{action:"test",subscription:sub});
  const expected=sub===s?200:502;
  if(r.status!==expected)console.log("TEST response",r.status,await r.clone().text());
  check("encrypted Web Push response "+expected,r.status===expected);
 }
 r=await post("/api/alfred",{message:"List my notifications"});
 const history=await r.json();
 check("notification delivery wakes foreground awareness without revealing notification contents",await pushHint==="refresh");pushWs.close(1000,"QA complete");
 check("actual persisted push receipts recalled via speech brain",r.status===200&&/Notification test received/.test(history.reply)&&/provider accepted/.test(history.reply)&&/attempt failed/.test(history.reply));
 const countSuccess=()=>requests.filter(x=>x.host==="web.push.apple.com"&&x.path==="/success").length;
 const before=countSuccess();
 r=await post("/api/alfred",{message:"Alfred, remind me in one second to check the garage"});
 const booked=await r.json();
 check("spoken reminder confirmed by the owner queue",r.ok&&/Queued.*check the garage/.test(booked.reply));
 for(let i=0;i<50&&countSuccess()===before;i++)await new Promise(resolve=>setTimeout(resolve,100));
 check("alarm dispatched an encrypted reminder to the isolated provider",countSuccess()===before+1);
 r=await post("/api/notifications",{action:"notification-history"});
 check("private history cannot be accessed through push management",r.status===400);
 const kv=await mf.getKVNamespace("MEMORY"),now=Date.now(),day=new Date(now-36000000).toISOString().slice(0,10);
 await kv.put("alfred-organizer-v1",JSON.stringify([{id:"qa",kind:"task",title:"Synthetic private task",done:false,date:day}]));
 await kv.put("batcomputer-bridge-status-v1",JSON.stringify({updated:now,openApps:[]}));
 r=await post("/api/voice-awareness",{});const events=await r.json();
 check("foreground intelligence identifies a real pending task and synced Batcomputer",r.status===200&&events.desktopState==="connected"&&events.events.some(x=>x.id.startsWith("tasks:"))&&!JSON.stringify(events).includes("Synthetic private task"));
 r=await post("/api/batcomputer",{action:"status"});check("Batcomputer bridge returns latest true heartbeat",(await r.json()).online===true);
 // V35: real Worker API with local storage and a separately simulated production service.
 const inferenceBefore=requests.filter(x=>x.host==="generativelanguage.googleapis.com").length;
 r=await mf.dispatchFetch(origin+"/api/batcomputer",{method:"POST",headers:{Origin:origin},body:JSON.stringify({action:"capabilities"})});
 check("V35 live integration endpoint rejects unsigned callers",r.status===401);
 r=await post("/api/batcomputer",{action:"capabilities"});const caps=await r.json();
 if(!caps.liveBridge?.reachable||!caps.liveBridge?.desktop?.online)console.log("Synthetic capability response",r.status,JSON.stringify(caps),JSON.stringify(liveBridgeRequests));
 check("V35 live read bridge is reachable and distinctly scoped",r.ok&&caps.liveBridge.reachable&&caps.liveBridge.desktop.online&&caps.sharedStorage);
 r=await post("/api/alfred",{message:"Alfred, do you have access to the Batcomputer and the apps?"});
 check("V35 speaks actual capabilities without inference",r.ok&&/read-only workspace queries/.test((await r.json()).reply));
 r=await post("/api/chat",{message:"List Batcomputer notes"});
 const notesReply=await r.json();
 check("V35 legacy chat reads production note titles through exact service contract",r.ok&&notesReply.response.includes("Synthetic live note")&&!notesReply.response.includes("Not sent to model"));
 for(const [msg,marker] of [["List Batcomputer files","live-file.txt"],["List BatCalendar","Synthetic live calendar event"],["List BatVision shared files","synthetic-shared.jpg"],["List Honolulu Project","Synthetic published entry"]]){
  r=await post("/api/alfred",{message:msg});check("V35 read-only live tool: "+msg,r.ok&&(await r.json()).reply.includes(marker));
 }
 r=await post("/api/alfred",{message:"Access BatCalendar"});
 check("V46 access request actually verifies live read",r.ok&&(await r.json()).reply.includes("Synthetic live calendar event"));
 const remoteCount=liveBridgeRequests.length;
 r=await post("/api/alfred",{message:"Add a task called V35 synthetic task",stream:true,speechPipeline:true});
 const taskReceipt=await r.text();
 check("V35 voice task generates a confirmed speech-ready receipt",r.ok&&taskReceipt.includes("speechReady")&&taskReceipt.includes("V35 synthetic task"));
 check("V35 task actually persisted only in test KV",(await kv.get("alfred-organizer-v1","json")).some(x=>x.title==="V35 synthetic task")&&liveBridgeRequests.length===remoteCount);
 r=await post("/api/alfred",{message:"Add a journal entry: V35 synthetic journal"});
 check("V35 journal write confirmed through real local Durable Object",r.ok&&/Saved your journal entry/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"List my journal"});
 check("V35 journal read returns the actual saved entry",r.ok&&(await r.json()).reply.includes("V35 synthetic journal"));
 await kv.put("batcomputer-bridge-status-v1",JSON.stringify({updated:Date.now()-180000,openApps:["files"]}));
 r=await post("/api/alfred",{message:"Open file explorer on the Batcomputer"});
 check("V35 stale local desktop cannot enqueue or use production heartbeat",r.ok&&/offline/.test((await r.json()).reply)&&!(await kv.get("batcomputer-bridge-commands-v1","json")));
 await kv.put("batcomputer-bridge-status-v1",JSON.stringify({updated:Date.now(),openApps:[]}));
 r=await post("/api/alfred",{message:"Open file explorer on the Batcomputer"});
 const queueReply=await r.json(),queue=await kv.get("batcomputer-bridge-commands-v1","json");
 check("V35 real isolated desktop enqueue reports queued, not opened",r.ok&&queueReply.reply.includes("not yet confirmed")&&queue?.some(x=>x.app==="files")&&liveBridgeRequests.length===remoteCount);
 check("V35 exact capability and workspace routes made no model requests",requests.filter(x=>x.host==="generativelanguage.googleapis.com").length===inferenceBefore);
 // V36: isolated execution using actual Worker persistence, not model-generated success.
 r=await post("/api/alfred",{message:"Complete task V35 synthetic task"});
 check("V36 task completion has a storage receipt",r.ok&&/Marked V35 synthetic task complete/.test((await r.json()).reply)&&(await kv.get("alfred-organizer-v1","json")).some(x=>x.title==="V35 synthetic task"&&x.done));
 r=await post("/api/intent",{text:"Reopen task V35 synthetic task"});
 check("V36 intent route reopens exact task",r.ok&&/pending/.test((await r.json()).reply)&&(await kv.get("alfred-organizer-v1","json")).some(x=>x.title==="V35 synthetic task"&&!x.done));
 r=await post("/api/alfred",{message:"Add event called V36 synthetic appointment on 2027-02-28 at 14:30"});
 check("V36 calendar action saves isolated organizer entry",r.ok&&/Saved V36 synthetic appointment/.test((await r.json()).reply)&&(await kv.get("alfred-organizer-v1","json")).some(x=>x.title==="V36 synthetic appointment"&&x.time==="14:30"));
 r=await post("/api/alfred",{message:"List test BatCalendar"});
 check("V36 test calendar list is explicitly local",r.ok&&(await r.json()).reply.includes("V36 synthetic appointment"));
 r=await post("/api/chat",{message:"Update journal entry containing V35 synthetic journal with V36 updated journal"});
 check("V36 transactional journal update confirmed from legacy chat",r.ok&&/Saved the test journal edit/.test((await r.json()).response));
 r=await post("/api/alfred",{message:"List my journal"});
 check("V36 updated journal persists",r.ok&&(await r.json()).reply.includes("V36 updated journal"));
 r=await post("/api/alfred",{message:"Open file explorer on the live Batcomputer"});
 check("V36 explicit production launch denied before any remote call",r.ok&&/Production writes and launches are disabled/.test((await r.json()).reply)&&liveBridgeRequests.length===remoteCount);
 r=await post("/api/batcomputer",{action:"ack",ids:queue.map(x=>x.id)});
 check("V36 browser cannot forge desktop ACK",r.status===400);
 r=await post("/api/alfred",{message:"Check last desktop launch status"});
 check("V36 queued desktop status remains unconfirmed",r.ok&&/not yet confirmed/.test((await r.json()).reply));
 check("V36 exact actions caused no model or production RPC calls",requests.filter(x=>x.host==="generativelanguage.googleapis.com").length===inferenceBefore&&liveBridgeRequests.length===remoteCount);
 // V47: real isolated task plans, authorization and actual tool receipts.
 const requestPlan=await post("/api/alfred",{message:"plan task: list test tasks; add test journal entry: V47 synthetic task receipt"});
 const planned=(await requestPlan.json()).reply,planId=planned.match(/Plan ([a-f0-9]{12})/)?.[1];
 check("V47 saved plan does not execute prematurely",requestPlan.ok&&!!planId&&/planned/.test(planned));
 r=await post("/api/alfred",{message:"execute plan "+planId});check("V47 verified test organizer and journal receipts",r.ok&&/completed.*test journal saved/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"execute plan "+planId});check("V47 completed plan cannot replay",r.ok&&/completed/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"List my journal"});check("V47 journal persisted exactly once",r.ok&&((await r.json()).reply.match(/V47 synthetic task receipt/g)||[]).length===1);
 r=await post("/api/alfred",{message:"do task: review my day"});check("V47 independent goal decomposes and verifies actual live read",r.ok&&/completed.*live BatCalendar.*records verified/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"list task plans"});check("V47 task plans survive subsequent requests",r.ok&&((await r.json()).reply.includes(planId)));
 r=await post("/api/notifications",{action:"task-plan-command"});check("V47 internal command not exposed through push endpoint",r.status===400);
 // V41: schedule dispatch runs the deployed scheduled handler and real DO.
 const prePulse=await post("/api/runtime-status",{}),pre=(await prePulse.json()).view.unified;
 const outBefore=requests.length, bridgeBefore=liveBridgeRequests.length;
 r=await mf.dispatchFetch(origin+"/cdn-cgi/local/scheduled?cron="+encodeURIComponent("*/5 * * * *"));
 check("V41 scheduled event handler executed",r.ok);
 let pulse=null;
 for(let i=0;i<30;i++){const sr=await post("/api/runtime-status",{});pulse=(await sr.json()).view?.unified;if(pulse?.pulses>pre.pulses)break;await new Promise(resolve=>setTimeout(resolve,100));}
 check("V41 pulse persisted cognitive state via actual Durable Object",pulse?.pulses===pre.pulses+1&&pulse.lastPulse>0&&pulse.consciousnessClaim===false);
 check("V41 pulse called neither an external provider nor production bridge",requests.length===outBefore&&liveBridgeRequests.length===bridgeBefore);
 r=await post("/api/runtime-event",{kind:"pulse",id:"v41:pulse:1"});
 check("V41 client cannot forge a scheduled observation",r.status===400);
 r=await post("/api/alfred",{message:"Show your unified cognition"});
 check("V41 awareness status comes from actual unified cycles",r.ok&&/background pulses/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"Pause background awareness"});
 check("V41 owner can pause scheduler",r.ok&&/paused/.test((await r.json()).reply));
 r=await post("/api/runtime-status",{});
 check("V41 pause persisted",r.ok&&(await r.json()).view.unified.backgroundPaused===true);
 r=await post("/api/alfred",{message:"Resume background awareness"});
 check("V41 owner can resume scheduler",r.ok&&/enabled/.test((await r.json()).reply));
 r=await post("/api/runtime-status",{});
 check("V41 resume persisted",r.ok&&(await r.json()).view.unified.backgroundPaused===false);
 // V42 private standalone messaging and shared conversation.
 const msg=(body,headers={})=>mf.dispatchFetch(origin+"/api/messages",{method:"POST",headers:{Origin:origin,Cookie:cookie,"Content-Type":"application/json",...headers},body:JSON.stringify(body),redirect:"manual"});
 r=await mf.dispatchFetch(origin+"/messages/",{redirect:"manual"});
 check("V42 unauthorized launch redirects to messages login",r.status===303&&r.headers.get("Location")==="/unlock?messages=1");
 r=await mf.dispatchFetch(origin+"/unlock?messages=1");check("V42 login preserves dedicated app identity",(await r.text()).includes("/messages/manifest.webmanifest"));
 r=await mf.dispatchFetch(origin+"/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:qa,messages:"1"}),redirect:"manual"});
 check("V42 login returns directly to text app",r.status===303&&r.headers.get("Location")==="/messages/");
 r=await mf.dispatchFetch(origin+"/messages/",{headers:{Cookie:cookie}});const page=await r.text();
 check("V42 authenticated PWA renders approved UI",r.ok&&page.includes("#42171c")&&page.includes("IMG_5336.jpeg")&&page.includes("Alfred is typing"));
 r=await mf.dispatchFetch(origin+"/messages/manifest.webmanifest");check("V42 separate installable app",(await r.json()).id==="/messages/");
 r=await mf.dispatchFetch(origin+"/api/messages",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+qa},body:JSON.stringify({action:"list"})});check("V42 bearer alone cannot read chat",r.status===401);
 r=await msg({action:"list"},{Origin:"https://attacker.invalid"});check("V42 cross-origin forbidden",r.status===403);
 const mid=crypto.randomUUID(),voiceBefore=requests.filter(x=>x.host==="api.elevenlabs.io").length;
 r=await msg({action:"send",id:mid,text:"What time is it?"});const conversation=await r.json();
 check("V42 real Alfred brain text reply and verified read receipt",r.ok&&conversation.rows[0].state==="read"&&conversation.rows[1].role==="assistant");
 const answer=conversation.rows[1].text;
 r=await msg({action:"send",id:mid,text:"What time is it?"});check("V42 duplicate message never executes again",r.ok&&(await r.json()).rows.length===2);
 r=await msg({action:"list"});check("V42 conversation survives independent request",(await r.json()).rows.length===2);
 r=await mf.dispatchFetch(origin+"/messages/",{headers:{Cookie:cookie}});
 const reader=r.body.getReader(),decoder=new TextDecoder();let html="";
 for(let part=await reader.read();!part.done;part=await reader.read())html+=decoder.decode(part.value,{stream:true});
 html+=decoder.decode();
 const bootstrap=JSON.parse(html.match(/id="messages-bootstrap"[^>]*>([\s\S]*?)<\/script>/)[1]);
 check("V42.1 navigation embeds the real authenticated conversation, no second client request required",r.ok&&bootstrap.rows.length===2&&bootstrap.rows[1].text===answer&&r.headers.get("Cache-Control").includes("no-store"));
 await exerciseMessagesClient(html);check("V42.2 actual bundled browser script reaches Online and enables the composer",true);
 await exerciseMessagesClient(html,{notification:true});check("V43 normal startup begins fresh, history remains available, notification opens saved conversation",true);
 r=await mf.dispatchFetch(origin+"/messages/?history=1",{redirect:"manual"});
 check("V43 notification launch preserves history mode through owner login",r.status===303&&r.headers.get("Location")==="/unlock?messages=2");
 r=await mf.dispatchFetch(origin+"/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:qa,messages:"2"}),redirect:"manual"});
 check("V43 notification sign-in routes back to previous conversations",r.status===303&&r.headers.get("Location")==="/messages/?history=1");

 await exerciseMessagesClient(html,{fail:true});check("V42.2 failed bootstrap leaves Connecting and offers retry",true);


 r=await post("/api/alfred",{message:"What did you just say?"});check("V42 voice recalls actual text turn",(await r.json()).reply===answer);
 check("V42 text did not invoke voice synthesis",requests.filter(x=>x.host==="api.elevenlabs.io").length===voiceBefore);
 // V44.1: A spoken or typed immediate notification is a real action, not model-generated prose.
 r=await post("/api/alfred",{message:"Can you send me a notification?"});
 check("V44.1 no Messages subscription reports missing, never simulates",(await r.json()).reply.includes("no Alfred Messages notification device"));
 const messageSub=await makeSub("messages-success");
 const notify=(action,subscription)=>mf.dispatchFetch(origin+"/api/messages-notifications",{method:"POST",headers:{Origin:origin,Cookie:cookie,"Content-Type":"application/json"},body:JSON.stringify({action,subscription})});
 r=await notify("enable",messageSub);check("V42 private messages subscription registered",r.ok);
 r=await notify("test",messageSub);check("V42 real encrypted test accepted by isolated provider",r.ok);
 r=await notify("messages-begin",messageSub);check("V42 internal notification action rejected",r.status===400);
 r=await mf.dispatchFetch(origin+"/messages/sw.js");check("V42 push click deep link scoped to Messages",(await r.text()).includes("openWindow('/messages/?history=1')"));
 r=await msg({action:"send",id:crypto.randomUUID(),text:"Alfred, remind me in one second to check the test message"});check("V42 explicit text reminder queued",r.ok);
 for(let i=0;i<50;i++){await new Promise(resolve=>setTimeout(resolve,100));r=await msg({action:"list"});if((await r.clone().json()).rows.some(x=>x.text==="Reminder: check the test message"))break;}
 check("V42 explicit background reminder arrives in persistent text thread",(await r.json()).rows.some(x=>x.text==="Reminder: check the test message"));
 check("V42 reminder uses dedicated Messages push subscription",requests.filter(x=>x.path==="/messages-success").length>=2);
 // A real DO pulse with current recorded task evidence; quiet hours are deterministic.
 const pushNs=await mf.getDurableObjectNamespace("PUSH_CENTER"),pushDO=pushNs.get(pushNs.idFromName("owner"));
 const pulseCall=id=>pushDO.fetch("https://push.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({app:"alfred",action:"unified-pulse",epoch:0,event:{kind:"pulse",id}})});
 const pushCount=()=>requests.filter(x=>x.path==="/messages-success").length;
 const beforeProactive=pushCount(),localHour=new Date(Date.now()-36000000).getUTCHours();
 const pulseId="v41:pulse:"+String(Math.floor(Date.now()/300000)+100);
 r=await pulseCall(pulseId);
 check("V42 real background pulse completes",r.ok);
 const afterProactive=pushCount();
 check("V42 fresh evidence triggers one intentional push during waking hours, none during quiet hours",afterProactive===beforeProactive+(localHour>=8&&localHour<21?1:0));
 r=await pulseCall(pulseId);check("V42 duplicate background pulse does not send again",r.ok&&pushCount()===afterProactive);
 if(afterProactive>beforeProactive){r=await msg({action:"list"});check("V42 proactive observation appears in conversation", (await r.json()).rows.some(x=>x.kind==="proactive"&&!x.text.startsWith("Reminder:")));}
 // V44 explicit care schedule, calendar and acknowledgements with real DO.
 r=await msg({action:"send",id:crypto.randomUUID(),text:"care reminder glucose daily at 08:00"});let careResult=await r.json();
 check("V44 owner can schedule recurring personal care without clinical inference",r.ok&&/Scheduled care reminder/.test(careResult.rows.at(-1).text));
 r=await msg({action:"send",id:crypto.randomUUID(),text:"list care reminders"});careResult=await r.json();check("V44 shared brain reads effective care schedule",r.ok&&/glucose/.test(careResult.rows.at(-1).text));
 r=await msg({action:"send",id:crypto.randomUUID(),text:"care reminder supplies now"});check("V44 owner can explicitly schedule a one-off care check-in",r.ok);
 const beforeCare=pushCount();
 r=await pulseCall("v41:pulse:"+String(Math.floor(Date.now()/300000)+101));
 check("V44 background care/calendar review succeeds",r.ok);
 if(localHour>=8&&localHour<21){
  r=await msg({action:"list"});const careRows=(await r.json()).rows;
  const careMessage=careRows.find(x=>x.text.includes("Reply ‘care done ")&&x.text.includes("supplies"));
  check("V44 actual background care reminder persisted before private push",!!careMessage&&pushCount()>beforeCare);
  const receipt=careMessage.text.match(/care done (\d+)/)[1];
  r=await msg({action:"send",id:crypto.randomUUID(),text:"care done "+receipt});careResult=await r.json();
  check("V44 acknowledgement is recorded without claiming medical monitoring",r.ok&&/Acknowledged.*not verified/.test(careResult.rows.at(-1).text));
 }else check("V44 quiet hours suppress routine push",pushCount()===beforeCare);
 r=await msg({action:"send",id:crypto.randomUUID(),text:"care reminders off"});careResult=await r.json();check("V44 owner can disable care and follow-ups",r.ok&&/turned off/.test(careResult.rows.at(-1).text));
 r=await msg({action:"send",id:crypto.randomUUID(),text:"calendar reminders 15 minutes before"});careResult=await r.json();check("V44 calendar lead time configurable",r.ok&&/15 minutes/.test(careResult.rows.at(-1).text));
 // V44.1 test through the exact authenticated text and voice paths.
 const prev=pushCount(),commandId=crypto.randomUUID();
 r=await msg({action:"send",id:commandId,text:"Can you send me a notification right now?"});let result=await r.json();
 check("V44.1 typed immediate push is accepted by real transport",r.ok&&pushCount()===prev+1&&/push provider accepted/i.test(result.rows.at(-1).text));
 check("V44.1 actual notification text stored in private thread",result.rows.some(x=>x.text==="Sir, our messages are coming through."&&x.kind==="proactive"));
 r=await msg({action:"send",id:commandId,text:"Can you send me a notification right now?"});check("V44.1 duplicate message never sends twice",r.ok&&pushCount()===prev+1);
 r=await post("/api/alfred",{message:"Send me a notification"});check("V44.1 spoken repeat is rate limited",r.ok&&/haven't sent a duplicate/.test((await r.json()).reply)&&pushCount()===prev+1);
 r=await post("/api/alfred",{message:"Send me a notification in ten minutes to check the test schedule"});
 let reply=(await r.json()).reply;check("V44.1 spoken scheduled notification queued",r.ok&&/Queued.*check the test schedule/.test(reply));
 const scheduledId=reply.match(/Reminder (\d+)/)[1];r=await post("/api/alfred",{message:"Cancel reminder "+scheduledId});check("V44.1 scheduled notification can be cancelled",/Cancelled/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"What notification did you just send?"});check("V44.1 conversation recalls verified provider result",/provider accepted/.test((await r.json()).reply));
 r=await notify("notification-command",messageSub);check("V44.1 direct internal action rejected",r.status===400);
 // Separate isolated PushCenter instance lets us verify the failure branch without waiting out the owner rate limit.
 const failureDO=pushNs.get(pushNs.idFromName("qa-v441-failure")),failedSub=await makeSub("messages-failure");
 const failureCall=body=>failureDO.fetch("https://push.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 r=await failureCall({action:"enable",app:"messages",epoch:0,subscription:failedSub});check("V44.1 isolated rejected provider registered",r.ok);
 r=await failureCall({action:"notification-command",app:"alfred",epoch:0,message:"send me a notification saying Private QA"});
 check("V44.1 provider rejection not reported as success",r.ok&&/did not confirm delivery/.test((await r.json()).reply)&&requests.some(x=>x.path==="/messages-failure"));
 // V45: exact owner commands, real isolated background delivery already verified above.
 r=await msg({action:"send",id:crypto.randomUUID(),text:"initiative settings"});let initiativeResult=await r.json();
 check("V45 actual conversation reports independent initiative settings",r.ok&&/initiative is on.*up to 4 unsolicited/.test(initiativeResult.rows.at(-1).text));
 r=await post("/api/alfred",{message:"initiative high"});check("V45 voice configures bounded frequency",r.ok&&/up to 6 unsolicited/.test((await r.json()).reply));
 r=await post("/api/alfred",{message:"initiative off"});check("V45 owner can stop unsolicited messages without disabling care",r.ok&&/initiative is off.*scheduled reminders still work/.test((await r.json()).reply));
 const initiativeBefore=pushCount();r=await pulseCall("v41:pulse:"+String(Math.floor(Date.now()/300000)+102));
 check("V45 paused initiative emits no unsolicited push",r.ok&&pushCount()===initiativeBefore);
 r=await notify("initiative-command",messageSub);check("V45 browser push endpoint cannot forge internal command",r.status===400);
 r=await post("/api/alfred",{message:"initiative on"});check("V45 owner can resume independent initiative",r.ok&&/initiative is on/.test((await r.json()).reply));
 r=await notify("disable",messageSub);check("V42 owner can revoke Messages push",r.ok);
 r=await post("/api/voice?stream=1",{text:"Synthetic QA only"});
 check("real streaming voice endpoint relays PCM response",r.status===200&&r.headers.get("Content-Type")==="audio/pcm"&&(await r.arrayBuffer()).byteLength===4800);
 const audio=new Uint8Array(108);audio.set(new TextEncoder().encode("RIFF"),0);audio.set(new TextEncoder().encode("WAVE"),8);
 r=await mf.dispatchFetch(origin+"/api/transcribe",{method:"POST",headers:{Origin:origin,Cookie:cookie,Authorization:"Bearer "+qa,"Content-Type":"audio/wav"},body:audio});
 check("real transcription endpoint preserves returned transcript",r.status===200&&(await r.json()).text==="Synthetic audio transcript");
 check("all outbound providers were isolated",requests.every(x=>["web.push.apple.com","api.elevenlabs.io","generativelanguage.googleapis.com","api.crossref.org"].includes(x.host)));
 console.log("ISOLATED WORKER SMOKE PASSED",passed,"checks");
 }
} finally{await mf.dispose()}
