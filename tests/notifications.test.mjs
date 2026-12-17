import test from "node:test";
import assert from "node:assert/strict";
import {validSubscription, dueReminders, encryptPush, generateVapid,b64,send,checkinPlan,PushCenter} from "../notifications.js";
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

test("casual check-ins vary during daytime Honolulu slots on alternate days only",()=>{
 const base=Date.parse("2026-12-16T00:00:00-10:00");let days=0;const messages=new Set(),starts=new Set();
 for(let d=0;d<14;d++){const day=base+d*86400000;let first=null;for(let m=0;m<1440;m+=15){const p=checkinPlan(day+m*60000);if(p){assert.ok(m>=600&&m<1080);assert.equal(p.day,new Date(day-36000000).toISOString().slice(0,10));messages.add(p.message);first??=m;}}if(first!==null){days++;starts.add(first)}}
 assert.equal(days,7);assert.ok(starts.size>1);assert.ok(messages.size>1);assert.equal(checkinPlan(NaN),null);
});
test("check-ins reserve at most one per owner, prefer latest Alfred device, honor opt-out and revocation",async()=>{
 const data=new Map();let queue=Promise.resolve();
 const store={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)},delete:async k=>data.delete(k),list:async({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix))),transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 const center=Object.create(PushCenter.prototype);center.state={storage:store};const calls=[];center.deliver=async(...a)=>{calls.push(a);return true};
 const base=Date.parse("2026-12-16T17:45:00-10:00");const now=checkinPlan(base)?base:base+86400000;
 await store.put("sub:alfred:old",{app:"alfred",epoch:2,enabledAt:1});await store.put("sub:alfred:new",{app:"alfred",epoch:2,enabledAt:2});await store.put("sub:batcomputer:new",{app:"batcomputer",epoch:2,enabledAt:3});await store.put("sub:alfred:revoked",{app:"alfred",epoch:1,enabledAt:4});
 const outcomes=await Promise.all([center.checkin(now,2),center.checkin(now,2)]);assert.deepEqual(outcomes.sort(),[false,true]);assert.equal(calls.length,1);assert.equal(calls[0][0],"sub:alfred:new");assert.match(calls[0][2],/^check-in-/);
 await store.put("checkins-enabled",false);assert.equal(await center.checkin(now+2*86400000,2),false);await store.put("checkins-enabled",true);assert.equal(await center.checkin(now+2*86400000,3),false);assert.equal(calls.length,1);
});
test("failed casual delivery cannot spam retry, and reminders take priority",async()=>{
 const data=new Map([["sub:alfred:one",{app:"alfred",epoch:0}]]);const store={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)},list:async({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix))),transaction:async fn=>fn(store)};
 const center=Object.create(PushCenter.prototype);center.state={storage:store};center.env={MEMORY:{get:async()=>[]}};let attempts=0;center.deliver=async()=>{attempts++;return false};
 const base=Date.parse("2026-12-16T17:45:00-10:00");const now=checkinPlan(base)?base:base+86400000;assert.equal(await center.checkin(now,0),false);assert.equal(await center.checkin(now,0),false);assert.equal(attempts,1);
 let casual=0;center.checkin=async()=>{casual++};await center.run(now,1,0);assert.equal(casual,0);
 center.env.MEMORY.get=async()=>[{id:"event",date:checkinPlan(now).day,time:"18:00"}];await center.run(now,0,0);assert.equal(casual,0);center.env.MEMORY.get=async()=>[];await center.run(now,0,0);assert.equal(casual,1);
});
