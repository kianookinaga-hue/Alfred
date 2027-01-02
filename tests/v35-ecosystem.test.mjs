import test from "node:test";
import assert from "node:assert/strict";
import {ecosystemIntent,ecosystemStatus,desktopSnapshot,describeEcosystem,liveRead,describeLiveRead,verifyCompanion,reviewEcosystem,auditLiveBridge,CAPABILITY_AUDIT_KEY} from "../ecosystem-tools.js";
test("capability questions never need model inference",()=>{
 for(const q of ["Alfred, do you have access to the Batcomputer and the apps?","Who are you?","What apps can you access?","Is the Batcomputer connected?"]) assert.equal(ecosystemIntent(q)?.kind,"capabilities",q);
});
test("launch allowlist and explicit mutations",()=>{
 assert.deepEqual(ecosystemIntent("Open file explorer on the Batcomputer"),{kind:"open",app:"files"});
 assert.equal(ecosystemIntent("Open BatComms")?.kind,"companion");
 assert.deepEqual(ecosystemIntent("Add a task called Test my build"),{kind:"task",title:"Test my build"});
 assert.equal(ecosystemIntent("Add a task called Test tomorrow")?.kind,"clarify-task");
 for(const q of ["How do I open notes?","Don't open notes","What if I add a task called test?","What is a task?","Open my bank account"])assert.equal(ecosystemIntent(q),null,q);
});
test("heartbeat freshness and future timestamps; no false claim of app access",async()=>{
 const now=1000000;
 assert.equal(desktopSnapshot({updated:now+1},now).online,false);
 assert.deepEqual(desktopSnapshot({updated:now-120000,openApps:["files"]},now).openApps,[]);
 const s=await ecosystemStatus({MEMORY:{get:async()=>({updated:now-1,openApps:["files","batcomms"]})},JOURNAL_STORE:{}},now);
 assert.equal(s.tools.desktopLaunch,true);assert.equal(s.tools.naturalToolModel,false);assert.deepEqual(s.desktop.openApps,["files"]);assert.match(describeEcosystem(s),/no direct connector/);
 const empty=await ecosystemStatus({MEMORY:{get:async()=>null}},now);assert.equal(empty.sharedStorage,true);assert.equal(empty.desktop.online,false);assert.match(describeEcosystem(empty),/No .*batcomputer heartbeat/i);
 const failed=await ecosystemStatus({MEMORY:{get:async()=>{throw Error("offline")}}},now);assert.equal(failed.sharedStorage,false);
});

test("live read uses only fixed read requests and no credentials, even when caller passes an arbitrary kind",async()=>{
 const seen=[];
 const env={BATCOMPUTER_CORE:{fetch:async req=>{
  seen.push([new URL(req.url).pathname,req.method,req.method==="POST"?await req.json():null]);
  assert.equal(req.headers.get("Authorization"),null);assert.equal(req.headers.get("Cookie"),null);
  return Response.json({entries:[{title:"Live task",done:false},{title:"Completed task",done:true}]});
 }}};
 assert.equal((await liveRead(env,"open")).ok,false);
 assert.equal((await liveRead(env,"__proto__")).ok,false);
 assert.match(await describeLiveRead(env,"calendar"),/Live task/);
 assert.deepEqual(seen,[["/api/organizer","POST",{action:"list"}]]);
 assert.doesNotMatch(await describeLiveRead(env,"calendar"),/Completed task/);
 assert.match(await describeLiveRead({},"calendar"),/could not verify/);
});
test("live status is distinct from local launch permission; stale and failed remote results stay honest",async()=>{
 const now=1000000;
 const env={MEMORY:{get:async()=>null},BATCOMPUTER_CORE:{fetch:async()=>Response.json({online:true,lastSync:now-1,openApps:["files","batcomms"]})}};
 const s=await ecosystemStatus(env,now);
 assert.equal(s.liveBridge.reachable,true);assert.equal(s.liveBridge.desktop.online,true);
 assert.deepEqual(s.liveBridge.desktop.openApps,["files"]);assert.equal(s.tools.desktopLaunch,false);
 assert.match(describeEcosystem(s),/read-only/);
 env.BATCOMPUTER_CORE.fetch=async()=>Response.json({error:"locked"},{status:403});
 const fail=await ecosystemStatus(env,now);assert.equal(fail.liveBridge.reachable,false);assert.match(describeEcosystem(fail),/could not be verified/);
});
test("explicit remote source selection, no interception of unrelated requests",()=>{
 assert.deepEqual(ecosystemIntent("List Batcomputer notes"),{kind:"live-read",source:"notes"});
 assert.deepEqual(ecosystemIntent("List BatCalendar"),{kind:"live-read",source:"calendar"});
 assert.deepEqual(ecosystemIntent("List BatVision shared files"),{kind:"live-read",source:"library"});
 assert.deepEqual(ecosystemIntent("List Honolulu Project"),{kind:"live-read",source:"archive"});
 assert.equal(ecosystemIntent("What would happen if I opened BatComms?"),null);
 assert.equal(ecosystemIntent("Read my Drifter Log about yesterday"),null);
});

test("V46 companion access is verified through fixed read-only contracts",async()=>{
 const seen=[];
 const env={BATCOMPUTER_CORE:{fetch:async r=>{seen.push(new URL(r.url).pathname);return Response.json({entries:[{title:"Verified"}]})}}};
 assert.match(await verifyCompanion(env,"batcalendar"),/Verified/);
 assert.match(await verifyCompanion(env,"batvision"),/could not verify/);
 assert.equal(await verifyCompanion(env,"batcomms"),null);
 assert.deepEqual(seen,["/api/organizer","/api/shared-library"]);
 assert.equal(ecosystemIntent("Access BatCalendar").verify,true);
 assert.equal(ecosystemIntent("Open BatCalendar").verify,false);
});

test("V47.1 conversational review queries perform independent read-only checks",async()=>{
 const paths=[];
 const env={MEMORY:{get:async()=>null},BATCOMPUTER_CORE:{fetch:async r=>{
  const path=new URL(r.url).pathname;paths.push(path);
  if(path==="/api/batcomputer")return Response.json({online:true,lastSync:Date.now(),openApps:[]});
  if(path==="/api/organizer")return Response.json({entries:[]});
  if(path==="/api/shared-library")return Response.json({error:"unavailable"},{status:503});
  if(path==="/internal/honolulu-archive")return Response.json({entries:[]});
  assert.fail("unexpected connector");
 }}};
 assert.equal(ecosystemIntent("Alfred, review my apps").kind,"app-review");
 assert.equal(ecosystemIntent("Check the Batcomputer").kind,"capabilities");
 assert.equal(ecosystemIntent("Could you review my companion apps?").kind,"app-review");
 assert.equal(ecosystemIntent("Don't review my apps"),null);
 const reply=await reviewEcosystem(env);
 assert.match(reply,/BatCalendar: verified read-only organizer/);
 assert.match(reply,/BatVision: read access could not be verified/);
 assert.match(reply,/Drifter Log: verified published archive/);
 assert.match(reply,/BatComms, BatNav and BatGarage have no direct/);
 assert.equal(paths.length,4);
});

test("V48 exact conversational connection questions shortcut model and never interpret writes",()=>{
 assert.deepEqual(ecosystemIntent("Tell me which of my apps are connected"),{kind:"app-review"});
 assert.deepEqual(ecosystemIntent("Alfred, tell me whether the Batcomputer is online"),{kind:"capabilities"});
 assert.equal(ecosystemIntent("Don't tell me which of my apps are connected"),null);
 assert.equal(ecosystemIntent("Tell me which of my apps are connected and delete my files"),null);
});


test("V50.1 reported denial, speech correction and natural access questions are deterministic read-only status",()=>{
 for(const q of ["The back computer","Bat computer","Can you access my Batcomputer?","Can you actually control the Batcomputer?","Do you have any access to the Batcomputer whatsoever?","You said you have no access to the Batcomputer whatsoever","Why can't you access the Batcomputer?","Are you able to access my Bat computer?","What do you have access to?"])assert.equal(ecosystemIntent(q)?.kind,"capabilities",q);
 for(const q of ["Don't open the Batcomputer","How can I access the Batcomputer?","What if you had access to the Batcomputer?","Change access to the Batcomputer","Create a task called Back computer"])assert.notEqual(ecosystemIntent(q)?.kind,"capabilities",q);
});
test("V50.1 authorization failure is not confused with desktop offline",async()=>{
 const env={MEMORY:{get:async()=>null},BATCOMPUTER_CORE:{fetch:async()=>Response.json({error:"locked"},{status:423})}};
 const s=await ecosystemStatus(env);
 assert.equal(s.liveBridge.reason,"authorization-blocked");
 assert.match(describeEcosystem(s),/refused authorization/);
 assert.match(await describeLiveRead(env,"calendar"),/refused authorization/);
});
test("V50.1 deployment audit is once per version, only allowlisted reads, no private data or production writes",async()=>{
 let calls=0;const kv=new Map();
 const env={CF_VERSION_METADATA:{id:"test-version"},MEMORY:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))},BATCOMPUTER_CORE:{fetch:async req=>{
  calls++;assert.equal(req.headers.get("Authorization"),null);assert.equal(req.headers.get("Cookie"),null);
  const q=req.method==="POST"?await req.json():null;
  if(q?.action==="status")return Response.json({online:false,lastSync:null});
  if(q?.action==="notes")return Response.json({notes:[{title:"PRIVATE"}]});
  if(q?.action==="files"||req.method==="GET")return Response.json({files:[]});
  assert.ok(["list","journal-list","honolulu-list"].includes(q?.action));
  return Response.json({entries:[]});
 }}};
 const r=await auditLiveBridge(env);assert.equal(calls,7);assert.ok(Object.values(r.checks).every(x=>x.ok));
 assert.equal(kv.size,1);assert.ok(kv.has(CAPABILITY_AUDIT_KEY));assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
 await auditLiveBridge(env);assert.equal(calls,7);
 assert.equal(await auditLiveBridge({...env,ALFRED_PRODUCTION_RELEASE:"v44.1"}),null);
 assert.equal(await auditLiveBridge({...env,BATCOMPUTER_CORE:null}),null);
});
