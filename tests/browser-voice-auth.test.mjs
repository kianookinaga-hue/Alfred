import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {browserApiSession,ownerGate} from "../owner-access.js";
const origin="https://test.invalid",env={DIAGNOSTIC_KEY:"synthetic-owner-key",OWNER_ATTEMPTS:{limit:async()=>({success:true})},INCIDENT_CONTROL:{getByName:()=>({fetch:async()=>Response.json({revokedBefore:0})})}};
const req=(path,opts={})=>new Request(origin+path,opts);
const login=async()=>{const request=req("/unlock",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({key:env.DIAGNOSTIC_KEY})});const response=await ownerGate(request,env,new URL(request.url));assert.equal(response.status,303);return response.headers.get("Set-Cookie").split(";")[0];};
test("signed same-origin browser session authorizes normal voice operations",async()=>{
 const cookie=await login();
 for(const path of ["/api/speaker/status","/api/alfred","/api/voice","/api/mobile-tools","/api/memory","/api/reflections","/api/initiative"]){
  const request=req(path,{method:"POST",headers:{Origin:origin,Cookie:cookie,Authorization:"Bearer stale-key"}});
  assert.equal(await browserApiSession(request,env,new URL(request.url)),true);
 }
 for(const path of ["/api/security","/api/status","/api/diagnostic"]){
  const request=req(path,{method:"POST",headers:{Origin:origin,Cookie:cookie}});
  assert.equal(await browserApiSession(request,env,new URL(request.url)),false);
 }
});
test("session authentication demands a valid cookie and same Origin",async()=>{
 const cookie=await login();
 for(const headers of [{Origin:"https://evil.invalid",Cookie:cookie},{Cookie:cookie},{Origin:origin,Cookie:cookie+"x"},{Origin:origin}]){
  const request=req("/api/speaker/status",{method:"POST",headers});
  assert.equal(await browserApiSession(request,env,new URL(request.url)),false);
 }
});
test("real Worker microphone startup no longer rejects stale saved key after a valid login",async()=>{
 let source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
 source=source.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}").replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
 const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
 const cookie=await login();
 const send=(path,headers)=>worker.fetch(req(path,{method:"POST",headers,body:"{}"}),env);
 const valid=await send("/api/speaker/status",{Origin:origin,Cookie:cookie,Authorization:"Bearer stale-key"});
 assert.equal(valid.status,200);assert.deepEqual(await valid.json(),{configured:false});
 assert.equal((await send("/api/speaker/status",{Origin:origin,Authorization:"Bearer session"})).status,401);
 assert.equal((await send("/api/speaker/status",{Origin:"https://evil.invalid",Cookie:cookie})).status,401);
 assert.equal((await send("/api/security",{Origin:origin,Cookie:cookie})).status,401);
 assert.equal((await send("/api/speaker/status",{Origin:origin,Authorization:"Bearer "+env.DIAGNOSTIC_KEY})).status,200);
});
