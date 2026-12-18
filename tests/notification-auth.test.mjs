import test from "node:test";
import assert from "node:assert/strict";
import {ownerGate} from "../owner-access.js";
const secret="test-only-secret",origin="https://alfred.example";
const enc=new TextEncoder();
async function token({version="",age=0,expired=false}={}){
 const seconds=Math.floor(Date.now()/1000),exp=expired?seconds-1:seconds+12*60*60-age;
 const nonce="0123456789abcdef0123456789abcdef";
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const data="alfred-owner-v1:"+exp+"."+nonce+(version?":"+version:"");
 const sig=Buffer.from(await crypto.subtle.sign("HMAC",key,enc.encode(data))).toString("hex");
 return "__Host-alfred-session="+exp+"."+nonce+"."+sig;
}
function request(path,cookie=""){return new Request(origin+path,{method:"POST",headers:{Cookie:cookie,Origin:origin}})}
test("signed-in notification requests never consume the login-attempt bucket",async()=>{
 let calls=0;const env={DIAGNOSTIC_KEY:secret,OWNER_ATTEMPTS:{limit:async()=>{calls++;return {success:false}}}};
 const cookie=await token({version:"codeword-v1"});
 for(let i=0;i<12;i++){const req=request("/api/notifications",cookie);assert.equal(await ownerGate(req,env,new URL(req.url),0,"codeword-v1"),null);}
 assert.equal(calls,0);
 // The exemption is not applied to unrelated endpoints.
 const req=request("/api/other",cookie);
 assert.equal((await ownerGate(req,env,new URL(req.url),0,"codeword-v1")).status,429);
 assert.equal(calls,1);
});
test("missing, expired, revoked, wrong-version and tampered owner sessions do not bypass security",async()=>{
 let calls=0;const env={DIAGNOSTIC_KEY:secret,OWNER_ATTEMPTS:{limit:async()=>{calls++;return {success:false}}}};
 const valid=await token({version:"codeword-v1"});
 const invalid=[["",0], [await token({version:"codeword-v1",expired:true}),0],[valid,Date.now()+1000],[await token({version:"other"}),0],[valid.slice(0,-1)+(valid.at(-1)==="a"?"b":"a"),0]];
 for(const [cookie,revoked] of invalid){const req=request("/api/notifications",cookie);assert.equal((await ownerGate(req,env,new URL(req.url),revoked,"codeword-v1")).status,401);}
 // With no codeword configured, an invalid session is still subject to the
 // original credential limiter and cannot reach the worker's guarded endpoint.
 const req=request("/api/notifications");assert.equal((await ownerGate(req,env,new URL(req.url))).status,429);
 assert.equal(calls,1);
});
