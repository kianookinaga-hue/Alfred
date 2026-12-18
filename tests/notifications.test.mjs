import test from "node:test";
import assert from "node:assert/strict";
import {validSubscription, dueReminders, encryptPush, generateVapid,b64,send,checkinPlan,PushCenter,decideCheckin,parseCheckinDecision} from "../notifications.js";
const enc=new TextEncoder();
const cat=(...a)=>Buffer.concat(a.map(x=>Buffer.from(x)));
async function derive(input,salt,info,n){const k=await crypto.subtle.importKey("raw",input,"HKDF",false,["deriveBits"]);return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},k,n*8))}
test("only supported HTTPS push providers and valid key sizes accepted",async()=>{
 const k=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const s={endpoint:"https://web.push.apple.com/test",keys:{p256dh:b64(await crypto.subtle.exportKey("raw",k.publicKey)),auth:b64(new Uint8Array(16))}};
 assert.equal(validSubscription(s),true);for(const endpoint of ["https://127.0.0.1/a","https://web.push.apple.com.evil.org/a","http://web.push.apple.com/a","https://web.push.apple.com:444/a"])assert.equal(validSubscription({...s,endpoint}),false);
});
test("encrypted payload round trips using RFC 8291 receiver derivation",async()=>{
 const receiver=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const pub=new Uint8Array(await crypto.subtle.exportKey("raw",receiver.publicKey)),auth=crypto.getRandomValues(new Uint8Array(16));
 const data={title:"Alfred",body:"Test"};const body=await encryptPush({keys:{p256dh:b64(pub),auth:b64(auth)}},data);
 assert.equal(body[20],65);const sender=body.slice(21,86),salt=body.slice(0,16);
 const remote=await crypto.subtle.importKey("raw",sender,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const secret=await crypto.subtle.deriveBits({name:"ECDH",public:remote},receiver.privateKey,256);
 const ikm=await derive(secret,auth,cat(enc.encode("WebPush: info\0"),pub,sender),32);
 const key=await derive(ikm,salt,enc.encode("Content-Encoding: aes128gcm\0"),16),nonce=await derive(ikm,salt,enc.encode("Content-Encoding: nonce\0"),12);
 const aes=await crypto.subtle.importKey("raw",key,"AES-GCM",false,["decrypt"]);
 const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:nonce},aes,body.slice(86)));
 assert.equal(plain.at(-1),2);assert.deepEqual(JSON.parse(new TextDecoder().decode(plain.slice(0,-1))),data);
 assert.equal((await generateVapid()).publicKey.length,87);
});
test("calendar notifications use Honolulu time and exclude completed or untimed entries",()=>{
 const now=Date.parse("2026-12-16T22:00:00-10:00");
 assert.deepEqual(dueReminders([{id:"a",date:"2026-12-16",time:"22:50"},{id:"b",date:"2026-12-16",time:"22:50",done:true},{id:"c",date:"2026-12-16",time:""},{id:"d",date:"2026-12-16",time:"23:30"}],now),[{id:"a",at:Date.parse("2026-12-16T22:50:00-10:00")}]);
});

test("push sender uses Workers-compatible manual redirects, never forwards credentials",async()=>{
 const pair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const sub={endpoint:"https://web.push.apple.com/test",keys:{p256dh:b64(await crypto.subtle.exportKey("raw",pair.publicKey)),auth:b64(crypto.getRandomValues(new Uint8Array(16)))}};
 const keys=await generateVapid();let calls=0;
 const success=await send(sub,{title:"Test"},keys,async(url,init)=>{calls++;assert.equal(url,sub.endpoint);assert.equal(init.redirect,"manual");assert.equal(init.method,"POST");assert.match(init.headers.Authorization,/^vapid t=/);assert.equal(init.headers["Content-Encoding"],"aes128gcm");assert.ok(init.body.length>86);return new Response(null,{status:201})});
 assert.equal(success.status,201);
 await assert.rejects(()=>send(sub,{title:"Test"},keys,async()=>{calls++;return new Response(null,{status:302,headers:{Location:"https://example.org"}})}),/Apple\/push network request/);assert.equal(calls,2);
 await assert.rejects(()=>send(sub,{title:"Test"},keys,async()=>{throw new TypeError("synthetic failure")}),/Apple\/push network request \(TypeError\)/);
});


test("AI evaluation opportunities are limited to four Honolulu daytime slots",()=>{
 const base=Date.parse("2026-12-17T00:00:00-10:00");const slots=new Set();
 for(let m=0;m<1440;m+=15){const p=checkinPlan(base+m*60000);if(p){assert.ok(m>=600&&m<1080);assert.equal(p.day,"2026-12-17");slots.add(p.slot);}}
 assert.equal(slots.size,4);assert.equal(checkinPlan(NaN),null);
});
test("AI may elect silence, create original messages, and fails closed without a canned fallback",async()=>{
 const context={localHour:12,pendingTasks:3,scheduledToday:1,hoursSinceLastCheckin:48};
 assert.equal(await decideCheckin({},context,async(_env,_model,opts)=>{assert.equal(opts.privateWriting,true);assert.equal(opts.stream,false);assert.equal(opts.messages.length,2);assert.deepEqual(JSON.parse(opts.messages[1].content),context);return {response:'{"send":false}'};}),null);
 const message="A quiet moment to collect your thoughts might be worthwhile, sir.";
 assert.equal(await decideCheckin({},context,async()=>({response:JSON.stringify({send:true,message})})),message);
 assert.equal(await decideCheckin({},context,async()=>{throw Error("offline")}),null);
 for(const raw of ["not JSON",'{"send":true,"message":"Call 911 now, sir."}','{"send":true,"message":"Your password is compromised."}','{"send":true,"message":"I need you to reply now."}','{"send":true,"message":"Visit https://example.com for a report."}'])assert.equal(parseCheckinDecision(raw),null);
});
function mockCenter(now){
 const data=new Map();let queue=Promise.resolve();const store={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)},delete:async k=>data.delete(k),list:async({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix))),transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 const center=Object.create(PushCenter.prototype);center.state={storage:store};center.env={MEMORY:{get:async()=>[]}};center.checkinClock=()=>now;center.checkinSecurity=async()=>({revokedBefore:2});const calls=[];center.deliver=async(...a)=>{calls.push(a);return true};return {center,store,calls};
}
test("one original AI push per owner, with opt-out, concurrent deduplication and security recheck",async()=>{
 const now=Date.parse("2026-12-17T12:00:00-10:00"),{center,store,calls}=mockCenter(now);let decisions=0;
 center.thinkCheckin=async context=>{decisions++;assert.equal(context.pendingTasks,1);assert.equal(context.scheduledToday,1);assert.ok(!JSON.stringify(context).includes("Private"));return "I hope you have a productive afternoon, sir."};
 await store.put("sub:alfred:old",{app:"alfred",epoch:2,enabledAt:1});await store.put("sub:alfred:new",{app:"alfred",epoch:2,enabledAt:2});await store.put("sub:batcomputer:new",{app:"batcomputer",epoch:2,enabledAt:3});await store.put("sub:alfred:revoked",{app:"alfred",epoch:1,enabledAt:4});
 const rows=[{kind:"task",title:"Private task"},{kind:"event",date:"2026-12-17",title:"Private event"}];
 const outcomes=await Promise.all([center.checkin(now,2,rows),center.checkin(now,2,rows)]);assert.deepEqual(outcomes.sort(),[false,true]);assert.equal(decisions,1);assert.equal(calls.length,1);assert.equal(calls[0][0],"sub:alfred:new");assert.equal(calls[0][3],"I hope you have a productive afternoon, sir.");
 assert.equal(await center.checkin(now+7200000,2,rows),false);
 await store.put("checkins-enabled",false);assert.equal(await center.checkin(now+86400000,2,rows),false);await store.put("checkins-enabled",true);assert.equal(await center.checkin(now+86400000,3,rows),false);assert.equal(calls.length,1);
});
test("silence is a real decision; a later slot can reconsider, but lockdown or failed delivery cannot spam",async()=>{
 const now=Date.parse("2026-12-17T10:00:00-10:00"),{center,store,calls}=mockCenter(now);await store.put("sub:alfred:one",{app:"alfred",epoch:2});let decisions=0;
 center.thinkCheckin=async()=>{decisions++;return null};assert.equal(await center.checkin(now,2),false);assert.equal(await center.checkin(now+900000,2),false);assert.equal(decisions,1);
 center.thinkCheckin=async()=>{decisions++;return "A gentle reminder to take your time, sir."};center.checkinSecurity=async()=>({locked:true,revokedBefore:2});center.checkinClock=()=>now+7200000;assert.equal(await center.checkin(now+7200000,2),false);assert.equal(calls.length,0);
 center.checkinSecurity=async()=>({revokedBefore:2});center.checkinClock=()=>now+14400000;let attempts=0;center.deliver=async()=>{attempts++;return false};assert.equal(await center.checkin(now+14400000,2),false);assert.equal(await center.checkin(now+21600000,2),false);assert.equal(attempts,1);
});
test("calendar and report notifications remain active without scheduled casual check-ins",async()=>{
 const now=Date.parse("2026-12-17T10:00:00-10:00"),{center,store,calls}=mockCenter(now);await store.put("sub:alfred:one",{app:"alfred",epoch:2});let casual=0;center.checkin=async()=>{casual++};
 await center.run(now,1,2);assert.equal(casual,0);assert.equal(calls[0][2],"report");center.env.MEMORY.get=async()=>[{id:"event",date:"2026-12-17",time:"10:30"}];await center.run(now,0,2);assert.equal(casual,0);assert.equal(calls[1][2],"calendar");center.env.MEMORY.get=async()=>[];await center.run(now,0,2);assert.equal(casual,0);assert.equal(calls.length,2);
});


test("check-in parser accepts fenced JSON but continues rejecting unsafe previews",()=>{
 assert.equal(parseCheckinDecision('```json\n{"send":true,"message":"A good moment to review your plans, sir."}\n```'),"A good moment to review your plans, sir.");
 assert.equal(parseCheckinDecision('```json\n{"send":true,"message":"Call 911 now, sir."}\n```'),null);
});
test("failed check-in is retried only in a later daytime slot; success stops further attempts",async()=>{
 const now=Date.parse("2026-12-17T10:00:00-10:00"),{center,store}=mockCenter(now);
 await store.put("sub:alfred:one",{app:"alfred",epoch:2});
 center.thinkCheckin=async()=>"A moment to review your priorities, sir.";
 let attempts=0;center.deliver=async()=>++attempts>1;
 assert.equal(await center.checkin(now,2),false);
 assert.equal(await center.checkin(now+900000,2),false);
 center.checkinClock=()=>now+7200000;
 assert.equal(await center.checkin(now+7200000,2),true);
 center.checkinClock=()=>now+14400000;
 assert.equal(await center.checkin(now+14400000,2),false);assert.equal(attempts,2);
});
test("background test is sent by cron and consumed once",async()=>{
 const now=Date.parse("2026-12-17T10:00:00-10:00"),{center,store,calls}=mockCenter(now);
 await store.put("sub:batcomputer:one",{app:"batcomputer",epoch:2});
 await store.put("background:sub:batcomputer:one",{epoch:2,queuedAt:now-60000});
 center.checkin=async()=>false;
 await center.run(now,0,2);await center.run(now+900000,0,2);
 assert.equal(calls.filter(c=>c[2]==="background-test").length,1);
 assert.equal(await store.get("background:sub:batcomputer:one"),undefined);
});
test("Batcomputer daily diagnostics reflect fresh check result and deduplicate",async()=>{
 const now=Date.parse("2026-12-17T10:00:00-10:00"),{center,store,calls}=mockCenter(now);
 await store.put("sub:batcomputer:one",{app:"batcomputer",epoch:2});
 center.checkin=async()=>false;
 center.env.MEMORY.get=async key=>key==="engineering:last-report"?{at:new Date(now-1000).toISOString(),ok:false}:[];
 await center.run(now,0,2);await center.run(now+900000,0,2);
 const notices=calls.filter(c=>c[2]==="daily-diagnostics");
 assert.equal(notices.length,1);assert.match(notices[0][3],/review the results/);
});

test("runtime notifications are based on a completed research receipt, respect active voice and opt-out, and never repeat",async()=>{
 const now=Date.parse("2026-12-18T13:00:00-10:00"),{center,store,calls}=mockCenter(now);
 await store.put("sub:alfred:one",{app:"alfred",epoch:2});
 const view={research:{reports:[{id:"public-result",at:now-1000}]},voice:{lastAt:now-600000,announced:[]}};
 assert.equal(await center.notifyRuntimeResult({...view,voice:{lastAt:now-1000}},"public-result",2,now),false);
 assert.equal(await center.notifyRuntimeResult({...view,voice:{announced:["runtime:public-result"]}},"public-result",2,now),false);
 await store.put("checkins-enabled",false);assert.equal(await center.notifyRuntimeResult(view,"public-result",2,now),false);
 await store.put("checkins-enabled",true);
 assert.equal(await center.notifyRuntimeResult(view,"public-result",2,now),true);
 assert.equal(await center.notifyRuntimeResult(view,"public-result",2,now),false);
 assert.equal(calls.length,1);assert.match(calls[0][3],/public research references/);
});
