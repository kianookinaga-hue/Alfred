import test from "node:test";
import assert from "node:assert/strict";
import {validSubscription, dueReminders, encryptPush, generateVapid,b64,send} from "../notifications.js";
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
