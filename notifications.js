import {reserveWorkspaceBudget,workspaceProposal} from "./workspace-ai.mjs";
import {taskPlanIntent,taskPlanOperation,executePlanStep,recoverReadOnlyPlan,recentRecovery} from "./task-execution.mjs";
import {initiativeIntent,initiativeSettings,initiativeState,chooseInitiative,reserveInitiative,initiativeMayDeliver,finishInitiative} from "./independent-initiative.mjs";
import {messagesEnabled,productionRelease,messagesOrigin} from "./release-policy.mjs";
import {notificationCommand,claimNotification,TEST_TEXT} from "./notification-command.mjs";
import {butlerIntent,butlerCommand,claimButler,finishButler,butlerMayDeliver,messagePreview,butlerQuiet} from "./butler-care.mjs";
import {messageOperation,proactiveCandidate,reserveProactive,appendProactive} from "./messages-store.mjs";
import {parseReminder,change,dispatch} from "./reminders.js";
import {beginNotification,finishNotification,notificationHistory} from "./notification-memory.js";
import { metacognitiveCycle } from "./metacognitive-core.js";
import {advanceRuntime,runtimeStatus,cleanRuntimeEvent} from "./persistent-runtime.js";
import { awarenessCycle, awarenessAlertEligible } from "./self-awareness.js";
import {executiveCycle,executiveStatus} from "./autonomous-executive.js";
import { runConversation } from "./conversation-model.js";
import { incidentCall, incidentDenied } from "./incident-control.js";
// Owner-only Web Push transport. Keys and subscriptions live in a private Durable Object.
const enc=new TextEncoder(), u8=x=>new Uint8Array(x);
const concat=(...parts)=>{const a=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){a.set(p,i);i+=p.length}return a};
export const b64=x=>btoa(String.fromCharCode(...u8(x))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const json=(x,status=200)=>Response.json(x,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const named=app=>app==="batcomputer"?"Batcomputer":"Alfred";
const icon=app=>app==="batcomputer"?"/batcomputer-192.png":"/alfred-icon-192-v2.png";
const validApp=a=>a==="alfred"||a==="batcomputer"||a==="messages";
export function validSubscription(s){
 try{if(!s||typeof s.endpoint!=="string"||s.endpoint.length>2000)return false;
 const u=new URL(s.endpoint),h=u.hostname;
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash||!((h==="web.push.apple.com"||h.endsWith(".push.apple.com"))||h==="fcm.googleapis.com"||h==="updates.push.services.mozilla.com"))return false;
 if(!/^[A-Za-z0-9_-]+$/.test(s.keys?.p256dh)||!/^[A-Za-z0-9_-]+$/.test(s.keys?.auth))return false;
 const p=unb64(s.keys.p256dh);return p.length===65&&p[0]===4&&unb64(s.keys.auth).length===16;
 }catch{return false}
}
async function hkdf(input,salt,info,n){
 const key=await crypto.subtle.importKey("raw",input,"HKDF",false,["deriveBits"]);
 return u8(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,n*8));
}
export async function encryptPush(subscription,payload){
 const receiver=unb64(subscription.keys.p256dh),auth=unb64(subscription.keys.auth);
 const remote=await crypto.subtle.importKey("raw",receiver,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const sender=u8(await crypto.subtle.exportKey("raw",pair.publicKey));
 const secret=u8(await crypto.subtle.deriveBits({name:"ECDH",public:remote},pair.privateKey,256));
 const ikm=await hkdf(secret,auth,concat(enc.encode("WebPush: info\0"),receiver,sender),32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const key=await hkdf(ikm,salt,enc.encode("Content-Encoding: aes128gcm\0"),16);
 const nonce=await hkdf(ikm,salt,enc.encode("Content-Encoding: nonce\0"),12);
 const aes=await crypto.subtle.importKey("raw",key,"AES-GCM",false,["encrypt"]);
 const data=concat(enc.encode(JSON.stringify(payload)),Uint8Array.of(2));
 if(data.length+16>4096)throw Error("Notification too long");
 const cipher=u8(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},aes,data));
 return concat(salt,Uint8Array.of(0,0,16,0,65),sender,cipher);
}
export async function generateVapid(){
 const p=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
 return {privateJwk:await crypto.subtle.exportKey("jwk",p.privateKey),publicKey:b64(await crypto.subtle.exportKey("raw",p.publicKey))};
}
export async function send(s,payload,keys,transport=fetch){
 let stage="VAPID signing";
 try{
 const key=await crypto.subtle.importKey("jwk",keys.privateJwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const aud=new URL(s.endpoint).origin;
 const message=b64(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"})))+"."+b64(enc.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+3600,sub:"https://alfred.kianookinaga.workers.dev"})));
 const sig=b64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,enc.encode(message)));
 stage="Payload encryption";
 const body=await encryptPush(s,payload);
 stage="Apple/push network request";
 // Workers with older compatibility dates do not support redirect:"error".
 // Manual mode never forwards credentials or the encrypted payload to a redirect.
 const response=await transport(s.endpoint,{method:"POST",redirect:"manual",headers:{"Authorization":"vapid t="+message+"."+sig+", k="+keys.publicKey,"TTL":"900","Urgency":"normal","Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm"},body,signal:AbortSignal.timeout(8000)});
 if([301,302,303,307,308].includes(response.status))throw Error("Redirect rejected");
 return response;
 }catch(e){const error=new Error(stage+" ("+(e?.name||"Error")+")");error.pushStage=stage;error.pushError=e?.name||"Error";throw error}
}
const keyFor=async(app,endpoint)=>"sub:"+app+":"+b64(await crypto.subtle.digest("SHA-256",enc.encode(endpoint)));
export function dueReminders(rows,now){
 return (Array.isArray(rows)?rows:[]).filter(x=>x&&!x.done&&typeof x.id==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&/^\d{2}:\d{2}$/.test(x.time)).map(x=>({id:x.id,at:Date.parse(x.date+"T"+x.time+":00-10:00")})).filter(x=>x.at>now&&x.at<=now+3600000);
}
// The clock bounds eligibility; the model, not the clock, decides whether to speak.
export function checkinPlan(now){
 if(!Number.isFinite(now))return null;
 const local=new Date(now-36000000),hour=local.getUTCHours();
 if(hour<10||hour>=18)return null;
 const day=local.toISOString().slice(0,10);
 return {day,slot:day+":"+Math.floor(hour/2),hour};
}
export function parseCheckinDecision(raw){
 if(typeof raw!=="string"||raw.length>1000)return null;
 let d;try{d=JSON.parse(raw.trim().replace(/^\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`$/i,"$1"))}catch{return null}
 if(!d||d.send!==true||typeof d.message!=="string")return null;
 const message=d.message.trim();
 // Lock-screen previews must be short, single-line, non-sensitive, and non-actionable.
 if(message.length<12||message.length>160||/[\r\n<>\d]/.test(message)||/https?:|www\.|@|\b(?:password|passcode|secret|address|diagnosis|medication|emergency|urgent|danger|police|surveillance|patrol|weapon|track|follow|confront|miss you|love you|need you|reply now|only me|always watching)\b/i.test(message))return null;
 return message;
}
export async function decideCheckin(env,context,infer=runConversation){
 try{
 const result=await infer(env,"@cf/meta/llama-3.1-8b-instruct-fp8-fast",{privateWriting:true,stream:false,max_tokens:180,temperature:0.65,messages:[
 {role:"system",content:"You are Alfred, a composed British personal assistant. This is a scheduled opportunity to decide independently whether an unsolicited, low-priority notification is worthwhile. When there has been no check-in in the past day, prefer a brief, useful original check-in. Be silent when a message would be repetitive or unwelcome. Do not invent events, feelings, activity, emergencies, or completed work. No demands for replies, emotional dependency, surveillance, medical advice, location details, names, numbers, sensitive information, links, or claims that you have been observing the owner. Keep any message natural, varied, private on a lock screen, and under 160 characters. You have no tools and cannot perform actions. Return only valid JSON: {\"send\":false} or {\"send\":true,\"message\":\"your original short message\"}."},
 {role:"user",content:JSON.stringify(context)}
 ]});return parseCheckinDecision(result?.response);
 }catch{return null;}
}
export class PushCenter {
 constructor(state,env){this.state=state;this.env=env;this.keys=null;state.blockConcurrencyWhile(async()=>{this.keys=await state.storage.get("vapid");if(!this.keys){this.keys=await generateVapid();await state.storage.put("vapid",this.keys)}})}
 async reminderDevices(epoch){
  const devices=await this.state.storage.list({prefix:"sub:",limit:12});
  return [...devices].filter(([,row])=>["alfred","messages"].includes(row.app)&&row.epoch===epoch).sort((a,b)=>Number(b[1].app==="messages")-Number(a[1].app==="messages"));
 }
 async alarm(){
  await dispatch(this.state.storage,Date.now(),async job=>{
   const sec=await this.checkinSecurity();
   if(!sec||sec.unavailable)return "retry";
   if(incidentDenied(sec)||(sec.revokedBefore||0)!==job.epoch)return "revoked";
   for(const [id,row] of (await this.reminderDevices(job.epoch)).filter(([,row])=>!job.messagesOnly||row.app==="messages")){
    if(row.app==="messages")await appendProactive(this.state.storage,job.epoch,"Reminder: "+job.title,Date.now(),"reminder-"+job.id+"-"+job.at);
    if(await this.deliver(id,row,"voice-reminder-"+job.id,"Reminder: "+job.title))return "accepted";
   }
   return "retry";
  });
 }
 // Hibernating owner-only signal channel. The only wire payload is a
 // generic refresh hint; protected data is read separately with fresh auth.
 async liveEvents(request){
  const epoch=Number(request.headers.get("X-Alfred-Epoch"));
  const sec=await this.checkinSecurity();
  if(!Number.isFinite(epoch)||!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==epoch)return json({error:"Access unavailable"},403);
  if(this.state.getWebSockets("alfred-live").length>=4)return json({error:"Too many live sessions"},429);
  const pair=new WebSocketPair(),client=pair[0],server=pair[1];
  this.state.acceptWebSocket(server,["alfred-live"]);
  server.serializeAttachment({epoch,expires:Date.now()+15*60000});
  return new Response(null,{status:101,webSocket:client});
 }
 async signalLiveEvents(){
  if(typeof this.state.getWebSockets!=="function")return;
  const sockets=this.state.getWebSockets("alfred-live");
  if(!sockets.length)return;
  const sec=await this.checkinSecurity();
  for(const ws of sockets)try{
   const a=ws.deserializeAttachment();
   if(!sec||incidentDenied(sec)||!a||a.epoch!==(sec.revokedBefore||0)||a.expires<=Date.now()){ws.close(1008,"Session expired");continue;}
   ws.send("refresh");
  }catch{}
 }
 webSocketMessage(ws){try{ws.close(1008,"Read-only channel")}catch{}}
 webSocketClose(ws,code,reason){try{ws.close(code,reason)}catch{}}
 webSocketError(ws){try{ws.close(1011,"Connection error")}catch{}}
 async fetch(request){
  try{
   if(new URL(request.url).pathname==="/live-events"&&request.headers.get("Upgrade")?.toLowerCase()==="websocket")return this.liveEvents(request);
   if(request.method!=="POST")return json({error:"Method not allowed"},405);
   const b=await request.json(),app=b.app;
   if(["messages-list","messages-begin","messages-finish"].includes(b.action)){
    if(!messagesEnabled(this.env)||app!=="messages")return json({error:"Unavailable"},403);
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const result=await messageOperation(this.state.storage,b);return json(result,result.status||200);
   }
   if(app==="messages"&&!messagesEnabled(this.env))return json({error:"Unavailable"},403);
   if(["workspace-ai-budget","workspace-ai-proposal"].includes(b.action)&&app==="alfred"){
    if(!this.env.BATCOMPUTER_CORE)return json({error:"Test-only operation"},403);
    const sec=await this.checkinSecurity();if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    if(b.action==="workspace-ai-budget")return json({reserved:await reserveWorkspaceBudget(this.state.storage)});
    if(!["save","confirm","cancel"].includes(b.command?.op))return json({error:"Invalid workspace action"},400);
    return json({result:await workspaceProposal(this.state.storage,b.epoch,b.command)});
   }
   if(b.action==="task-plan-command"&&app==="alfred"){
    if(!this.env.BATCOMPUTER_CORE)return json({error:"Test-only operation"},403);
    const authorized=async()=>{const sec=await this.checkinSecurity();return !!sec&&!incidentDenied(sec)&&(sec.revokedBefore||0)===b.epoch};
    if(!await authorized())return json({error:"Access unavailable"},403);
    const cmd=taskPlanIntent(b.message);if(!cmd)return json({error:"Invalid plan command"},400);
    return json({reply:await taskPlanOperation(this.state.storage,b.epoch,cmd,{authorized,execute:s=>executePlanStep(this.env,s)})});
   }
   if(b.action==="initiative-command"&&app==="alfred"){
    if(!this.env.BATCOMPUTER_CORE)return json({error:"Test-only operation"},403);
    const sec=await this.checkinSecurity();if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const cmd=initiativeIntent(b.message);if(!cmd)return json({error:"Invalid initiative command"},400);
    return json({reply:await initiativeSettings(this.state.storage,b.epoch,cmd)});
   }
   if(b.action==="notification-command"&&app==="alfred"){
    if(!messagesEnabled(this.env))return json({error:"Unavailable"},403);
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const cmd=notificationCommand(b.message);
    if(!cmd)return json({error:"Invalid notification command"},400);
    if(cmd.op==="invalid")return json({reply:cmd.reply});
    const devices=(await this.reminderDevices(b.epoch)).filter(([,row])=>row.app==="messages").sort((a,b)=>b[1].enabledAt-a[1].enabledAt);
    if(cmd.op==="help")return json({reply:devices.length?"Yes, sir. Alfred Messages has a registered notification device. Say ‘send me a notification now’ or ‘send me a notification in ten minutes’.":"Yes, sir. Enable notifications in Alfred Messages on your phone first; then I can send you real notifications."});
    if(!devices.length)return json({reply:"Sir, no Alfred Messages notification device is registered. Open the installed Messages app, enable notifications, then try again. Nothing was sent or scheduled."});
    if(cmd.op==="schedule")return json({reply:await change(this.state.storage,cmd.command,b.epoch)});
    const store=this.state.storage;
    const id=await claimNotification(store,b.epoch);
    if(!id)return json({reply:"Sir, a notification was requested within the last 30 seconds. Please wait before sending another. I haven't sent a duplicate."});
    const current=await this.checkinSecurity(),target=await store.get(devices[0][0]);
    if(!current||incidentDenied(current)||(current.revokedBefore||0)!==b.epoch||!target||target.epoch!==b.epoch)return json({reply:"Sir, access or the notification subscription changed. Nothing was sent."});
    await appendProactive(store,b.epoch,cmd.text,Date.now(),"explicit-"+id);
    const result=await this.deliver(devices[0][0],target,"explicit-notification-"+(cmd.text===TEST_TEXT?"test-":"message-")+id,cmd.text,true);
    return json({reply:result.ok?"Sir, I sent the message and the push provider accepted it. I cannot yet confirm your phone displayed it.":"Sir, the message is saved in our conversation, but the push provider did not confirm delivery. Please check your Messages notification settings and try again after 30 seconds."});
   }
   if(b.action==="butler-command"&&app==="alfred"){
    if(!messagesEnabled(this.env))return json({error:"Unavailable"},403);
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const command=butlerIntent(b.message);
    if(!command)return json({error:"Invalid care command"},400);
    if(command.op==="add"&&!(await this.reminderDevices(b.epoch)).some(([,row])=>row.app==="messages"))return json({reply:"Enable notifications in Alfred Messages first, sir. Nothing was scheduled."});
    return json({reply:await butlerCommand(this.state.storage,b.epoch,command)});
   }
   if(b.action==="voice-reminder"&&app==="alfred"){
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const cmd=parseReminder(b.message);
    if(!cmd||cmd.error)return json({error:"Invalid reminder"},400);
    if(cmd.op==="add"&&!(await this.reminderDevices(b.epoch)).length)
     return json({reply:"Enable Alfred notifications on your device first. Nothing was scheduled."});
    return json({reply:await change(this.state.storage,cmd,b.epoch)});
   }
   if(["unified-pulse","unified-control"].includes(b.action)&&app==="alfred"){
    if(!this.env.BATCOMPUTER_CORE)return json({error:"Test-only operation"},403);
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
    const store=this.state.storage;
    if(b.action==="unified-control"){
      if(typeof b.enabled!=="boolean")return json({error:"Invalid awareness setting"},400);
      await store.put("v41-background-paused",!b.enabled);
      return json({ok:true});
    }
    const event=cleanRuntimeEvent(b.event);
    if(event?.kind!=="pulse"||!/^v41:pulse:\d+$/.test(event.id))return json({error:"Invalid pulse"},400);
    try{await this.runButler(b.epoch);}catch{console.warn("[V44] Care/calendar review unavailable");}
    if(await store.get("v41-background-paused")===true)return json({ok:true,paused:true});
    const r=await advanceRuntime(this.env,store,event,b.epoch);
    if(r&&!r.duplicate){
      const authorized=async()=>{const current=await this.checkinSecurity();return !!current&&!incidentDenied(current)&&(current.revokedBefore||0)===b.epoch&&await store.get("v41-background-paused")!==true;};
      await recoverReadOnlyPlan(store,b.epoch,{authorized,execute:s=>executePlanStep(this.env,s)}).catch(()=>{});
    }
    if(r&&!r.duplicate)await this.runProactive(r.view,b.epoch).catch(()=>console.warn("[V42] Proactive delivery unavailable"));
    return r?json({ok:true,duplicate:r.duplicate===true}):json({error:"Pulse unavailable"},503);
   }
   if(b.action==="runtime-event"&&app==="alfred"){
    const event=cleanRuntimeEvent(b.event);
    if(!event||event.kind==="pulse")return json({error:"Invalid runtime event"},400);
    const r=await advanceRuntime(this.env,this.state.storage,event,b.epoch);
    if(!r)return json({error:"Runtime event not confirmed"},503);
    if(!r.duplicate){
     await this.signalLiveEvents().catch(()=>{});
     // Evaluate actual system events outside the foreground response; existing
     // epoch, quiet-hour, consent, rate and deduplication checks still apply.
     if(this.env.BATCOMPUTER_CORE&&["organizer","desktop","turn"].includes(event.kind))
       this.state.waitUntil(this.runIndependent(r.view,b.epoch).catch(()=>{}));
    }
    if(r.researchCompleted)await this.notifyRuntimeResult(r.view,r.researchCompleted,b.epoch).catch(()=>false);
    return json({ok:true,view:r.view,duplicate:r.duplicate===true});
   }
   if(b.action==="live-refresh"&&app==="alfred"){await this.signalLiveEvents();return json({ok:true});}
   if(b.action==="runtime-status"&&app==="alfred"){
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==(b.epoch||0))return json({error:"Runtime access unavailable"},403);
    const view=await runtimeStatus(this.state.storage,b.epoch||0);if(view?.unified)view.unified.backgroundPaused=await this.state.storage.get("v41-background-paused")===true;return json({view});
   }
   if(b.action==="notification-history"&&app==="alfred"){
    const sec=await this.checkinSecurity();
    if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==(b.epoch||0))return json({error:"Notification history unavailable"},403);
    return json({history:await notificationHistory(this.state.storage)});
   }
   if(b.action==="scheduled"){
    let pushFailed=false;
    if(productionRelease(this.env)){
     const sec=await this.checkinSecurity();
     if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==b.epoch)return json({error:"Access unavailable"},403);
     try{await this.runButler(b.epoch);}catch{console.warn("[V44] Care/calendar review unavailable");}
    }
    try{await this.run(b.now,b.reportCount,b.epoch)}catch(e){pushFailed=true;console.error("[ALFRED] Scheduled push review failed",e?.name||"Error")}
    try{await executiveCycle(this.env,this.state.storage,Date.now(),b.epoch)}catch(e){console.error("[ALFRED] Executive review failed",e?.name||"Error")}
    try{
      const snapshot=await awarenessCycle(this.env,this.state.storage,Date.now(),b.epoch);
      if(snapshot){console.log("[ALFRED] Awareness review completed",snapshot.cycles,snapshot.system.diagnostics);await this.notifyAwareness(snapshot,b.epoch);}
    }catch(e){console.error("[ALFRED] Awareness review failed",e?.name||"Error")}
    try{await metacognitiveCycle(this.env,this.state.storage,Date.now(),b.epoch)}catch(e){console.error("[ALFRED] Metacognitive review failed",e?.name||"Error")}
    try{
      const r=await advanceRuntime(this.env,this.state.storage,{kind:"observe",id:"scan:"+Math.floor(Date.now()/900000)},b.epoch);
      if(productionRelease(this.env)&&r&&!r.duplicate)await this.runProactive(r.view,b.epoch).catch(()=>{});
      const latest=r?.researchCompleted||r?.view?.research?.reports?.[0]?.id;
      if(latest)await this.notifyRuntimeResult(r.view,latest,b.epoch);
    }catch(e){console.error("[ALFRED] Unified runtime review failed",e?.name||"Error")}
    return pushFailed?json({error:"Scheduled push review failed"},503):json({ok:true})
   }
   if(b.action==="executive-status"&&app==="alfred")return json(await executiveStatus(this.state.storage));
   if(!validApp(app))return json({error:"Invalid app"},400);
   if(b.action==="key")return json({publicKey:this.keys.publicKey});
   if(!validSubscription(b.subscription))return json({error:"Invalid subscription"},400);
   const id=await keyFor(app,b.subscription.endpoint),store=this.state.storage,existing=await store.get(id);
   if(b.action==="disable"){await store.delete(id);await store.delete("delivery:"+id);await store.delete("background:"+id);return json({ok:true})}
   if(b.action==="status"){
    const registered=!!existing&&existing.epoch===(b.epoch||0);
    const latest=registered?await store.get("delivery:"+id):null;
    const queued=registered?await store.get("background:"+id):null;
    return json({registered,latest:latest||null,background:queued||null,checkinsEnabled:app==="alfred"?(await store.get("checkins-enabled"))!==false:false});
   }
   if(b.action==="background-test"){
    if(!existing||existing.epoch!==(b.epoch||0))return json({error:"Enable notifications first"},409);
    const queued=await store.get("background:"+id);
    if(queued&&queued.epoch===(b.epoch||0)&&Date.now()-queued.queuedAt<30*60000)return json({ok:true,queuedAt:queued.queuedAt});
    const previous=await store.get("delivery:"+id);if(previous?.tag==="background-test"&&Date.now()-previous.at<30*60000)return json({error:"Wait 30 minutes before queuing another background test"},429);
    const queuedAt=Date.now();await store.put("background:"+id,{queuedAt,epoch:b.epoch||0});return json({ok:true,queuedAt});
   }
   if(["checkins-status","checkins-on","checkins-off"].includes(b.action)){
    if(app!=="alfred")return json({error:"Manage check-ins in Alfred"},400);
    const registered=!!existing&&existing.epoch===(b.epoch||0);
    if(b.action!=="checkins-status"){
     if(!registered)return json({error:"Enable notifications first"},409);
     await store.put("checkins-enabled",b.action==="checkins-on");
    }
    return json({registered,checkinsEnabled:(await store.get("checkins-enabled"))!==false});
   }
   if(b.action==="enable"){
    if(!existing&&(await store.list({prefix:"sub:",limit:13})).size>=12)return json({error:"Device limit reached"},409);
    await store.put(id,{app,subscription:b.subscription,epoch:b.epoch||0,lastTest:existing?.lastTest||0,sent:existing?.epoch===b.epoch?existing.sent||{}:{},enabledAt:Date.now()});return json({ok:true,checkinsEnabled:app==="alfred"?(await store.get("checkins-enabled"))!==false:false})
   }
   if(b.action==="test"){
    if(!existing||existing.epoch!==(b.epoch||0))return json({error:"Enable notifications first"},409);
    if(Date.now()-existing.lastTest<30000)return json({error:"Test limited to once every 30 seconds"},429);
    existing.lastTest=Date.now();await store.put(id,existing);
    const result=await this.deliver(id,existing,"test","Notification test received. All systems operational.",true);
    return result.ok?json({ok:true,accepted:true}):json({error:result.error},502)
   }
   return json({error:"Unknown action"},400)
  }catch{return json({error:"Notification service unavailable"},503)}
 }
 async runProactive(view,epoch){
  if(this.env.BATCOMPUTER_CORE)return this.runIndependent(view,epoch);
  const store=this.state.storage;
      const now=Date.now(),prior=await store.get("v42-proactive"),candidate=proactiveCandidate(view,now,prior?.epoch===epoch?prior.keys:[]);
      const devices=(await this.reminderDevices(epoch)).filter(([,row])=>row.app==="messages").sort((a,b)=>b[1].enabledAt-a[1].enabledAt);
      if(candidate&&devices.length&&!await butlerQuiet(store,epoch,now)&&await reserveProactive(store,epoch,candidate,now)){
       const current=await this.checkinSecurity();
       if(current&&!incidentDenied(current)&&(current.revokedBefore||0)===epoch&&await store.get(devices[0][0])&&await store.get("v41-background-paused")!==true){
        await appendProactive(store,epoch,candidate.text,now);
        await this.deliver(devices[0][0],devices[0][1],"messages-proactive",candidate.text);
       }
      }
 }
 async runIndependent(view,epoch){
  if(!this.env.BATCOMPUTER_CORE)return;
  const store=this.state.storage,now=this.checkinClock();
  if(await store.get("v41-background-paused")===true||await butlerQuiet(store,epoch,now))return;
  const devices=(await this.reminderDevices(epoch)).filter(([,row])=>row.app==="messages").sort((a,b)=>b[1].enabledAt-a[1].enabledAt);
  if(!devices.length)return;
  const [state,ledger,legacy,recovery]=await Promise.all([initiativeState(store,epoch),store.get("v42-messages"),store.get("v42-proactive"),recentRecovery(store,epoch,now)]);
  const candidate=chooseInitiative({view,ledger,state,legacy,epoch,now,recovery});if(!candidate)return;
  const id=await reserveInitiative(store,epoch,candidate,now);if(!id)return;
  const current=await this.checkinSecurity(),target=await store.get(devices[0][0]),time=this.checkinClock();
  if(!current||incidentDenied(current)||(current.revokedBefore||0)!==epoch||!target||target.epoch!==epoch||await store.get("v41-background-paused")===true||await butlerQuiet(store,epoch,time)||!await initiativeMayDeliver(store,epoch,id,candidate,time))return;
  await appendProactive(store,epoch,candidate.text,time,"initiative-"+id);
  const tag=candidate.kind==="evidence"?"messages-proactive":"initiative-"+candidate.kind+"-"+id;
  const accepted=await this.deliver(devices[0][0],target,tag,candidate.text);
  await finishInitiative(store,epoch,id,accepted);
 }
 async runButler(epoch){
  const store=this.state.storage;
  const devices=(await this.reminderDevices(epoch)).filter(([,row])=>row.app==="messages").sort((a,b)=>b[1].enabledAt-a[1].enabledAt);
  if(!devices.length)return;
  const rows=await this.env.MEMORY.get("alfred-organizer-v1","json").catch(()=>null);
  const claims=await claimButler(store,epoch,rows,Date.now(),productionRelease(this.env)?20:10);
  for(const claim of claims){
   const sec=await this.checkinSecurity();
   if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==epoch)return;
   const target=await store.get(devices[0][0]);
   if(!target||target.epoch!==epoch||!await butlerMayDeliver(store,epoch,claim.key))continue;
   // Generic push payload and tag; details stay inside the signed-in conversation.
   await appendProactive(store,epoch,claim.text,Date.now(),"butler-"+crypto.randomUUID());
   const accepted=await this.deliver(devices[0][0],target,"butler-reminder-"+claim.kind+"-"+crypto.randomUUID(),claim.text);
   await finishButler(store,epoch,claim.key,accepted);
  }
 }
 async deliver(id,row,tag,body,diagnostic=false){
  const store=this.state.storage;
  let notificationId=null;
  try{notificationId=await beginNotification(store,row.app,tag,row.app==="messages"?messagePreview(tag,body):body)}catch(e){console.error("[PUSH] Receipt start unavailable",e?.name||"Error")}
  let result;try{const origin=row.app==="batcomputer"?"https://batcomputer-os.kianookinaga.workers.dev":"https://alfred.kianookinaga.workers.dev";const messages=row.app==="messages";const testOrigin=messagesOrigin(this.env);const notification={title:named(row.app),body:messages?messagePreview(tag,body):body,tag,icon:messages?testOrigin+"/messages/icon.png":origin+icon(row.app),navigate:messages?testOrigin+"/messages/?history=1":origin+"/",silent:false};const response=await send(row.subscription,{web_push:8030,notification,title:notification.title,body:notification.body,tag},this.keys);
   if(response.status===404||response.status===410){await this.state.storage.delete(id);result={ok:false,error:"Subscription expired. Disable this device, then enable again."};}
   else if(response.ok)result={ok:true};else{let reason="";try{const d=await response.json();if(typeof d.reason==="string"&&/^[a-zA-Z0-9_-]{1,80}$/.test(d.reason))reason=" ("+d.reason+")"}catch{}result={ok:false,error:"Push provider rejected request: HTTP "+response.status+reason};}
  }catch(e){result={ok:false,error:"Push transport failed: "+(e?.pushStage||"delivery")+" ("+(e?.pushError||e?.name||"Error")+")."};}
  try{await finishNotification(store,notificationId,id,tag,result)}catch(e){
   console.error("[PUSH] Receipt completion unavailable",e?.name||"Error");
   try{await store.put("delivery:"+id,{at:Date.now(),tag,accepted:result.ok,error:result.error||null})}catch{}
  }
  if(["alfred","messages"].includes(row.app))await this.signalLiveEvents().catch(()=>{});
  console.log("[PUSH]",row.app,tag,result.ok?"accepted":result.error);
  return diagnostic?result:result.ok;
 }
 async notifyAwareness(snapshot,epoch,now=Date.now()){
  const store=this.state.storage;
  if(!awarenessAlertEligible(snapshot,await store.get("awareness:last-alert"),now)||(await store.get("checkins-enabled"))===false)return false;
  const security=await this.checkinSecurity();
  if(!security||incidentDenied(security)||(security.revokedBefore||0)!==(epoch||0))return false;
  const target=await store.transaction(async tx=>{
   if(!awarenessAlertEligible(snapshot,await tx.get("awareness:last-alert"),now)||(await tx.get("checkins-enabled"))===false)return null;
   const devices=await tx.list({prefix:"sub:",limit:12});
   const rows=[...devices].filter(([,row])=>row.app==="alfred"&&row.epoch===(epoch||0)).sort((a,b)=>(b[1].enabledAt||0)-(a[1].enabledAt||0));
   if(!rows.length)return null;
   // Record the attempt before dispatch to prevent duplicate unsolicited alerts.
   await tx.put("awareness:last-alert",{at:now,issue:snapshot.watch.issueKey});
   return rows[0];
  });
  if(!target||!(await store.get(target[0]))||(await store.get("checkins-enabled"))===false)return false;
  return this.deliver(target[0],target[1],"awareness-review","Repeated system diagnostics need attention. Open Alfred to review.");
 }
 async notifyRuntimeResult(view,id,epoch,now=Date.now()){
  const store=this.state.storage,report=view?.research?.reports?.find(r=>r.id===id);
  if(!report||now-report.at<0||now-report.at>1800000||view.voice?.announced?.includes("runtime:"+String(id).slice(0,88))||Math.max(view.voice?.lastAt||0,view.voice?.lastSession||0)>now-180000)return false;
  const sec=await this.checkinSecurity();if(!sec||incidentDenied(sec)||(sec.revokedBefore||0)!==(epoch||0))return false;
  const target=await store.transaction(async tx=>{
   if((await tx.get("checkins-enabled"))===false)return null;
   const prior=await tx.get("runtime:last-alert");
   if(prior&&(prior.id===id||now-prior.at<86400000))return null;
   const subs=await tx.list({prefix:"sub:",limit:12});
   const row=[...subs].filter(([,x])=>x.app==="alfred"&&x.epoch===(epoch||0)).sort((a,b)=>(b[1].enabledAt||0)-(a[1].enabledAt||0))[0];
   if(!row)return null;
   await tx.put("runtime:last-alert",{id,at:now});return row;
  });
  if(!target||!(await store.get(target[0]))||(await store.get("checkins-enabled"))===false)return false;
  const active=await this.checkinSecurity();if(!active||incidentDenied(active)||(active.revokedBefore||0)!==(epoch||0))return false;
  return this.deliver(target[0],target[1],"runtime-research","I've gathered public research references. Open Alfred to review them.");
 }
 async run(now,reportCount,epoch){
  // Migrate available historical receipts before any expired subscription cleanup.
  try{await notificationHistory(this.state.storage)}catch(e){console.error("[PUSH] Receipt history unavailable",e?.name||"Error")}
  const rows=await this.env.MEMORY.get("alfred-organizer-v1","json");
  const reminders=dueReminders(rows,now),store=this.state.storage,subs=await store.list({prefix:"sub:",limit:12});
  const plan=checkinPlan(now);
  const engineering=plan&&[...subs.values()].some(x=>x.app==="batcomputer")?await this.env.MEMORY.get("engineering:last-report","json").catch(()=>null):null;
  let prioritized=false;
  for(const [id,row] of subs){
   if(row.epoch!==(epoch||0)){await store.delete(id);await store.delete("delivery:"+id);await store.delete("background:"+id);continue}
   const queued=await store.get("background:"+id);
   if(queued){
    // Claim before contacting the provider: at most one background test per request.
    await store.delete("background:"+id);
    if(queued.epoch===(epoch||0)&&queued.queuedAt<=now&&now-queued.queuedAt<=30*60000){
     await this.deliver(id,row,"background-test","Background notification test. This was sent by the server while the app could be closed.");prioritized=true;
    }else if(queued.epoch===(epoch||0)&&queued.queuedAt>now){await store.put("background:"+id,queued);}
   }
   if(!await store.get(id)||row.app==="messages")continue;
   const sent=Object.fromEntries(Object.entries(row.sent||{}).filter(([,t])=>t>now-86400000));
   const due=reminders.filter(x=>!sent[x.id+":"+x.at]);
   let changed=false;
   if(due.length){prioritized=true;if(await this.deliver(id,row,"calendar","Upcoming calendar entry. Open the app to review your schedule.")){for(const x of due)sent[x.id+":"+x.at]=now;changed=true}}
   // A genuine daily system briefing for Batcomputer, based on recent diagnostics.
   // Do not claim the system is healthy unless a fresh check actually passed.
   const reportAt=Date.parse(engineering?.at),fresh=Number.isFinite(reportAt)&&reportAt<=now&&now-reportAt<3600000;
   if(row.app==="batcomputer"&&plan&&fresh&&typeof engineering.ok==="boolean"&&!due.length&&!reportCount&&!queued&&!sent["diagnostics:"+plan.day]){
    const last=await store.get("delivery:"+id);
    if(last?.tag!=="daily-diagnostics"||last.accepted||now-last.at>=2*3600000){
     const body=engineering.ok?"Daily diagnostics completed. Recent system checks passed.":"Daily diagnostics completed. Open Batcomputer to review the results.";
     if(await this.deliver(id,row,"daily-diagnostics",body)){sent["diagnostics:"+plan.day]=now;changed=true}
    }
   }
   if(reportCount>0&&await this.deliver(id,row,"report","Scheduled report is ready. Open the app to review."))changed=true;
   if(changed&&await store.get(id))await store.put(id,{...row,sent});
  }
  // Do not add a casual message to a cycle with an actual reminder or report.
  // Unsolicited alerts are driven by verified awareness events, not clock-based check-ins.
 }
 async checkin(now,epoch,rows=[]){
  const plan=checkinPlan(now);if(!plan)return false;
  const store=this.state.storage;
  const ticket=await store.transaction(async tx=>{
   if((await tx.get("checkins-enabled"))===false||await tx.get("checkins-day")===plan.day||await tx.get("checkins-evaluation-slot")===plan.slot)return null;
   const last=await tx.get("checkins-last-attempt")||0;
   const delivered=await tx.get("checkins-last-delivery")||0;
   if((last&&now-last<2*3600000)||(delivered&&now-delivered<86400000))return null;
   const devices=await tx.list({prefix:"sub:",limit:12});
   const candidates=[...devices].filter(([,row])=>row.app==="alfred"&&row.epoch===(epoch||0)).sort((a,b)=>(b[1].enabledAt||0)-(a[1].enabledAt||0)||a[0].localeCompare(b[0]));
   if(!candidates.length)return null;
   await tx.put("checkins-evaluation-slot",plan.slot);
   return {last:delivered,target:candidates[0]};
  });
  if(!ticket)return false;
  const entries=Array.isArray(rows)?rows:[];
  const context={localHour:plan.hour,pendingTasks:entries.filter(x=>x?.kind==="task"&&!x.done).length,scheduledToday:entries.filter(x=>x&&!x.done&&x.date===plan.day&&x.kind!=="task").length,hoursSinceLastCheckin:ticket.last?Math.floor((now-ticket.last)/3600000):null};
  const activity=await executiveStatus(store);
  const completed=activity.lastResult;
  if(completed&&Date.parse(completed.at)<=now&&now-Date.parse(completed.at)<86400000)context.recentCompletedReview=completed.job;
  const message=await this.thinkCheckin(context);
  // Provider failure or an AI decision to stay silent never triggers a canned fallback.
  if(!message){console.log("[PUSH] Alfred check-in: model chose silence or returned no usable message");return false;}
  const security=await this.checkinSecurity();
  if(!security||incidentDenied(security)||(security.revokedBefore||0)!==(epoch||0))return false;
  const current=this.checkinClock();
  if(checkinPlan(current)?.day!==plan.day)return false;
  const target=await store.transaction(async tx=>{
   if((await tx.get("checkins-enabled"))===false||await tx.get("checkins-day")===plan.day)return null;
   const last=await tx.get("checkins-last-attempt")||0,delivered=await tx.get("checkins-last-delivery")||0;if((last&&current-last<2*3600000)||(delivered&&current-delivered<86400000))return null;
   const row=await tx.get(ticket.target[0]);if(!row||row.epoch!==(epoch||0)||row.app!=="alfred")return null;
   await tx.put("checkins-last-attempt",current);
   return [ticket.target[0],row];
  });
  if(!target)return false;
  if((await store.get("checkins-enabled"))===false||!(await store.get(target[0])))return false;
  const delivered=await this.deliver(target[0],target[1],"check-in-"+plan.day,message);
  if(delivered){await store.put("checkins-day",plan.day);await store.put("checkins-last-delivery",current);}
  return delivered;
 }
 thinkCheckin(context){return decideCheckin(this.env,context)}
 checkinSecurity(){return incidentCall(this.env,"status")}
 checkinClock(){return Date.now()}
}
export function centerCall(env,body){
 if(!env.PUSH_CENTER)return Promise.resolve(json({error:"Notification service not configured"},503));
 return env.PUSH_CENTER.get(env.PUSH_CENTER.idFromName("owner")).fetch("https://push.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
export async function pushApi(request,env,app,epoch){
 if(request.method!=="POST"||request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"Forbidden"},403);
 const raw=await request.text();if(raw.length>6000)return json({error:"Request too large"},413);
 let b;try{b=JSON.parse(raw)}catch{return json({error:"Invalid JSON"},400)}
 if(app==="messages"&&!["key","enable","disable","status","test"].includes(b?.action))return json({error:"Unknown action"},400);
 return centerCall(env,{action:["workspace-ai-budget","workspace-ai-proposal","task-plan-command","initiative-command","notification-command","butler-command","messages-list","messages-begin","messages-finish","voice-reminder","scheduled","executive-status","runtime-event","runtime-status","notification-history","live-refresh","unified-control","unified-pulse"].includes(b?.action)?"invalid":b?.action,subscription:b?.subscription,app,epoch:epoch||0});
}
export function pushAssets(path,app){
 if(path==="/notification-sw.js")return new Response("self.addEventListener('push',e=>{let d={};try{d=e.data?.json()||{};d=d.notification||d}catch{}e.waitUntil(self.registration.showNotification("+JSON.stringify(named(app))+",{body:typeof d.body==='string'?d.body:'New notification. Open the app to review.',icon:"+JSON.stringify(icon(app))+",tag:typeof d.tag==='string'?d.tag:'notice',data:{url:'/'}}))});self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{const list=await clients.matchAll({type:'window',includeUncontrolled:true});for(const c of list){if(new URL(c.url).origin===self.location.origin){await c.focus();return}}await clients.openWindow('/')})())});",{headers:{"Content-Type":"application/javascript; charset=utf-8","Cache-Control":"no-cache","Service-Worker-Allowed":"/","X-Content-Type-Options":"nosniff"}});
 if(path!=="/notifications")return null;
 const nonce=crypto.randomUUID();
 const page='<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>'+named(app)+' Notifications</title><style>body{background:#090a0c;color:#dedede;font:16px system-ui;margin:0;padding:24px}main{max-width:480px;margin:auto}h1{font-size:22px;letter-spacing:2px;color:#d08b8d}button,a{display:block;box-sizing:border-box;width:100%;margin:12px 0;padding:14px;color:#eee;background:#1a1719;border:1px solid #74383c;text-align:center;font:inherit}button:disabled{opacity:.45}p{line-height:1.6;color:#bcbcbc}</style><main><h1>'+named(app).toUpperCase()+' // NOTIFICATIONS</h1><p>Private previews. Calendar and report reminders only after you enable this device.</p><p>Alfred sends unsolicited alerts when a verified system change warrants attention. Routine clock-based check-ins are disabled. Calendar reminders and notification tests remain available.</p><button id="checkins" disabled>CHECK-INS: LOADING</button><button id="enable" disabled>ENABLE NOTIFICATIONS</button><button id="test" disabled>SEND TEST NOTIFICATION</button><button id="background" disabled>QUEUE BACKGROUND TEST</button><button id="local" disabled>LOCAL DISPLAY TEST</button><button id="disable" disabled>DISABLE THIS DEVICE</button><p id="diagnostics" style="font-size:12px"></p><p id="delivery" style="font-size:13px"></p><p id="status" role="status" aria-live="polite">Connecting…</p><a href="/">RETURN TO SYSTEM</a></main><script nonce="'+nonce+'">('+"function client(){\n const $=id=>document.getElementById(id),status=s=>$(\"status\").textContent=s;\n let reg,manager,key,sub,registered=false,checkinsEnabled=true;\n const diagnostics=()=>{$(\"diagnostics\").textContent=\"Home Screen: \"+(navigator.standalone||matchMedia(\"(display-mode: standalone)\").matches?\"yes\":\"no\")+\" | Permission: \"+(window.Notification?.permission||\"unavailable\")+\" | Push: \"+(window.pushManager?\"declarative\":manager?\"standard\":\"unavailable\")+\" | Device: \"+(registered?\"registered\":sub?\"subscription found\":\"not registered\")};\n const timeout=(promise,label)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(Error(label+\" timed out\")),12000))]);\n const api=async(action,subscription)=>{const r=await fetch(\"/api/notifications\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},body:JSON.stringify({action,subscription}),credentials:\"same-origin\",signal:AbortSignal.timeout(15000)});if(r.status===401||r.redirected)throw Error(\"Sign in again from the installed app.\");let d;try{d=await r.json()}catch{if(r.status===429)throw Error(\"Notification requests are temporarily limited. Wait one minute and try again.\");throw Error(\"Notification server returned HTTP \"+r.status)}if(!r.ok)throw Error(d.error||\"Server returned HTTP \"+r.status);return d};\n const receipt=async()=>{if(!sub)return;const d=await api(\"status\",sub.toJSON());registered=d.registered;checkinsEnabled=d.checkinsEnabled!==false;if(d.background)$(\"delivery\").textContent=\"Background test queued. Check again after the next 15-minute server cycle.\";else if(d.latest)$(\"delivery\").textContent=\"Last server push: \"+new Date(d.latest.at).toLocaleString()+\" — \"+(d.latest.accepted?\"Accepted by push provider (phone display not confirmed)\":d.latest.error);else $(\"delivery\").textContent=\"No recorded server delivery yet.\";};\n const buttons=()=>{$(\"enable\").disabled=!manager||!key;$(\"test\").disabled=!registered;$(\"background\").disabled=!registered;$(\"disable\").disabled=!sub;$(\"local\").disabled=!reg||window.Notification?.permission!==\"granted\";$(\"checkins\").disabled=!registered;$(\"checkins\").textContent=\"CASUAL CHECK-INS: \"+(checkinsEnabled?\"ON\":\"OFF\");$(\"checkins\").setAttribute(\"aria-pressed\",String(checkinsEnabled));diagnostics()};\n const guard=fn=>async()=>{for(const b of document.querySelectorAll(\"button\"))b.disabled=true;try{await fn()}catch(e){status((e.name&&e.name!==\"Error\"?e.name+\": \":\"\")+(e.message||\"Notification request failed\"))}finally{buttons()}};\n $(\"enable\").onclick=guard(async()=>{\n  if(window.Notification?.permission===\"denied\")throw Error(\"Notifications are denied. Open iPhone Settings > Notifications and allow this app.\");\n  status(\"Requesting permission and registering device…\");\n  if(!sub)sub=await manager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(key.replace(/-/g,\"+\").replace(/_/g,\"/\").padEnd(Math.ceil(key.length/4)*4,\"=\")),c=>c.charCodeAt(0))});\n  const prefs=await api(\"enable\",sub.toJSON());registered=true;checkinsEnabled=prefs.checkinsEnabled!==false;await receipt();status(\"Device registered. Send a test notification, then lock your phone.\")\n });\n $(\"checkins\").onclick=guard(async()=>{const prefs=await api(checkinsEnabled?\"checkins-off\":\"checkins-on\",sub.toJSON());checkinsEnabled=prefs.checkinsEnabled;status(checkinsEnabled?\"Occasional Alfred check-ins enabled.\":\"Casual check-ins paused. Calendar and report notifications remain enabled.\")});\n $(\"test\").onclick=guard(async()=>{status(\"Sending encrypted push…\");try{await api(\"test\",sub.toJSON())}finally{await receipt()}status(\"Push provider accepted the test. Check Notification Center. If nothing appears, try the local display test.\")});\n $(\"background\").onclick=guard(async()=>{await api(\"background-test\",sub.toJSON());await receipt();status(\"Queued. Close the app and lock your phone; a server test should arrive on the next 15-minute cycle.\")});\n $(\"local\").onclick=guard(async()=>{await reg.showNotification(document.title.replace(\" Notifications\",\"\"),{body:\"Local display test. This does not test the server connection.\",tag:\"local-test\"});status(\"Local display request succeeded. Check Notification Center.\")});\n $(\"disable\").onclick=guard(async()=>{await api(\"disable\",sub.toJSON());await sub.unsubscribe();sub=null;registered=false;$(\"delivery\").textContent=\"\";status(\"Subscription removed. Tap Enable to register again.\")});\n (async()=>{try{\n  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform===\"MacIntel\"&&navigator.maxTouchPoints>1);\n  if(ios&&!navigator.standalone&&!matchMedia(\"(display-mode: standalone)\").matches)throw Error(\"Open the installed Home Screen app, not this Safari tab. If needed, use Share > Add to Home Screen.\");\n  manager=window.pushManager||null;\n  if(\"serviceWorker\" in navigator){try{await timeout(navigator.serviceWorker.register(\"/notification-sw.js\",{scope:\"/\"}),\"Service worker registration\");reg=await timeout(navigator.serviceWorker.ready,\"Service worker activation\");}catch(e){if(!manager)throw e;}}\n  manager=manager||reg?.pushManager;\n  if(!manager)throw Error(\"This browser does not expose Web Push.\");\n  key=(await api(\"key\")).publicKey;if(typeof key!==\"string\"||key.length!==87)throw Error(\"Invalid server public key.\");\n  sub=await timeout(manager.getSubscription(),\"Subscription lookup\");if(sub)await receipt();status(registered?\"Device registered. Manage check-ins or send a test.\":sub?\"Existing subscription found. Tap Enable to reconnect.\":\"Ready. Tap Enable Notifications.\");\n }catch(e){status((e.name&&e.name!==\"Error\"?e.name+\": \":\"\")+(e.message||\"Setup failed\"))}finally{buttons()}})();\n}"+')()</script></html>';
 return new Response(page,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; connect-src 'self'; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'","X-Content-Type-Options":"nosniff"}});
}



