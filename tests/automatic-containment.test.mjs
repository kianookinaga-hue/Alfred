import test from "node:test";import assert from "node:assert/strict";import {IncidentControl} from "../incident-control.js";import {ownerGate} from "../owner-access.js";
test("five rejected logins activate a bounded shared login-only containment without invalidating existing sessions",async()=>{
 const map=new Map(),tx={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const controller=new IncidentControl({storage:{transaction:fn=>fn(tx)}});
 const env={DIAGNOSTIC_KEY:"fixture-primary",OWNER_ATTEMPTS:{limit:async()=>({success:true})},INCIDENT_CONTROL:{getByName:()=>({fetch:(url,opts)=>controller.fetch(new Request(url,opts))})}};
 const call=async(path,body={})=>(await controller.fetch(new Request("https://internal/"+path,{method:"POST",body:JSON.stringify(body)}))).json();
 const send=async(path,fields,cookie="")=>{const url=new URL("https://test.invalid"+path),s=await call("status");return ownerGate(new Request(url,fields?{method:"POST",headers:{Origin:url.origin,Cookie:cookie,Accept:"text/html"},body:new URLSearchParams(fields)}:{headers:{Cookie:cookie,Accept:"text/html"}}),env,url,s.revokedBefore,s.codewordVersion,s.loginLockedUntil)};
 const first=await send("/unlock",{key:"fixture-primary"}),cookie=first.headers.get("Set-Cookie").split(";")[0];
 for(let i=0;i<4;i++)assert.equal((await send("/unlock",{key:"wrong"})).status,401);
 const fifth=await send("/unlock",{key:"wrong"});assert.equal(fifth.status,423);assert.match(await fifth.text(),/AUTOMATIC LOGIN CONTAINMENT/);
 const s=await call("status");assert.equal(s.locked,false);assert.equal(s.revokedBefore,0);assert.ok(s.loginLockedUntil>Date.now());
 assert.equal(await send("/",null,cookie),null);
 assert.equal((await send("/unlock",{key:"fixture-primary"})).status,423);
 await call("event",{kind:"batcomputer-signin-failed"});
 assert.equal((await call("status")).loginLockedUntil,s.loginLockedUntil);
 map.get("incident-v1").loginLockedUntil=Date.now()-1;
 assert.equal((await send("/unlock",{key:"fixture-primary"})).status,303);
});
