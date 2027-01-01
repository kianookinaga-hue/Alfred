import test from "node:test";
import assert from "node:assert/strict";
import {advanceAnticipation,anticipationView,anticipationQuestion,describeAnticipation,routineIntent,anticipationContext} from "../anticipation.mjs";
import {advanceRuntime,readRuntimeMirror,RUNTIME_KEY,runtimeIntent,describeRuntime} from "../persistent-runtime.js";
import {buildVoiceAwareness} from "../voice-initiative.js";
const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,T=Date.parse("2026-12-01T08:00:00-10:00");
const world={organizer:{tasks:2,appointments:1,conflicts:1},diagnostics:{state:"passed"},desktop:{state:"connected"},memory:{history:5}};
const step=(s,now,event={kind:"observe"},extra={})=>advanceAnticipation(s,{now,event,world,...extra});
function train(domain="organizer"){
 let s;const text=domain==="organizer"?"plan my day":domain==="system"?"run diagnostics":"check the Batcomputer";
 for(let i=0;i<4;i++)s=step(s,T+i*DAY+10*MIN,{kind:"turn",user:i===3?"Unrelated private data":text});
 return s;
}
test("learns only completed exact requests across distinct observed days, no private data",()=>{
 let s;for(let i=0;i<100;i++)s=step(s,T+i*100,{kind:"turn",user:"plan my day"});
 assert.equal(s.days.length,1);assert.equal(s.metrics.issued,0);
 assert.equal(routineIntent("don't plan my day"),null);assert.equal(routineIntent("I said plan my day yesterday"),null);
 s=train();assert.equal(s.days.length,4);assert.doesNotMatch(JSON.stringify(s),/Unrelated private data/);
 assert.equal(s.metrics.issued,0);
});
test("predicts before a later request, prepares actual snapshot and ranks scenarios without mutations",()=>{
 const now=T+4*DAY-10*MIN;
 let s=step(train(),now);assert.equal(s.pending.support,3);assert.equal(s.pending.sample,4);
 assert.equal(s.prepared.choice,"review-conflicts");assert.equal(s.prepared.alternative,"leave-unchanged");
 const v=anticipationView(s,now);assert.match(describeAnticipation(v,"anticipated",now),/3 of 4/);assert.match(anticipationContext(v,now),/requiresApprovalForChanges/);
 s=step(s,now+15*MIN,{kind:"turn",user:"plan my day"},{world:{...world,organizer:{tasks:2,appointments:1,conflicts:0}}});
 assert.equal(s.metrics.hit,1);assert.equal(s.pending,null);assert.equal(s.metrics.issued,1);
 assert.equal(step(s,now+16*MIN,{kind:"turn",user:"plan my day"}).metrics.hit,1);
});
test("unobserved forecast windows are not treated as negative outcomes; accepts only later observed requests",()=>{
 const now=T+4*DAY-10*MIN;
 let s=step(train(),now);
 s=step(s,T+4*DAY+3*HOUR);
 assert.equal(s.metrics.unobserved,1);assert.equal(s.metrics.missedObserved,0);
 s=step(train(),now);s=step(s,T+4*DAY+30*MIN,{kind:"turn",user:"Other request"});s=step(s,T+4*DAY+3*HOUR);
 assert.equal(s.metrics.missedObserved,1);assert.equal(s.metrics.unobserved,0);assert.equal(s.metrics.hit,0);
 s=step(train(),now);s=step(s,T+40*DAY);
 assert.equal(s.metrics.unobserved,1);assert.equal(s.days.length,0);
});
test("preparation and proactive speech respect opt-outs, stale snapshots, authorization and cooldown",()=>{
 const now=T+4*DAY+5*MIN;
 assert.equal(step(train(),now,{kind:"observe"},{paused:true}).prepared,null);
 let s=step(train(),now),v=anticipationView(s,now);
 const runtime={workspaceEpoch:7,observedAt:now,anticipation:v,presence:{paused:false},voice:{lastSession:now-20*MIN,lastAt:now-20*MIN,announced:[]}};
 assert.ok(anticipationQuestion(runtime,now,7));
 assert.equal(anticipationQuestion(runtime,now,undefined),null);
 assert.equal(anticipationQuestion(runtime,now,8),null);
 assert.equal(anticipationQuestion(runtime,now+36*MIN,7),null);
 assert.equal(anticipationQuestion({...runtime,presence:{paused:true}},now,7),null);
 assert.equal(anticipationQuestion({...runtime,voice:{...runtime.voice,lastAt:now-1000}},now,7),null);
 assert.equal(buildVoiceAwareness({runtime},now,7).events.length,1);
 assert.equal(buildVoiceAwareness({runtime,engineering:{at:new Date(now).toISOString(),ok:false}},now,7).events.filter(e=>e.id.startsWith("anticipation:")).length,0);
 s=step(s,now+MIN,{kind:"initiative",source:v.prepared.id});
 assert.equal(anticipationQuestion({...runtime,observedAt:now+MIN,anticipation:anticipationView(s,now+MIN)},now+MIN,7),null);
 s=step(s,now+2*MIN,{kind:"turn",user:"stop learning my routines"});
 assert.equal(s.enabled,false);assert.equal(s.days.length,0);assert.equal(s.prepared,null);
 s=step(s,now+3*MIN,{kind:"turn",user:"plan my day"});
 assert.equal(s.days.length,0);
 s=step(s,now+4*MIN,{kind:"turn",user:"resume learning my routines"});assert.equal(s.enabled,true);
});
test("self diagnostics report read failures and unavailable records without claiming hardware validation",()=>{
 const s=step(null,T,{kind:"observe"},{world:{},readErrors:2}),v=anticipationView(s,T);
 assert.match(describeAnticipation(v,"self-check",T),/2 read errors/);
 assert.match(describeAnticipation(v,"self-check",T),/unavailable/);
 assert.match(describeAnticipation(v,"self-check",T),/not a live hardware or speech test/);
 for(const type of ["system","desktop"]){const p=step(train(type),T+4*DAY).prepared;assert.equal(p.domain,type);assert.ok(p.choice);assert.match(describeAnticipation({at:T+4*DAY,prepared:p},"anticipated",T+4*DAY),/read-only/);}
});
test("integrated runtime persists evidence once and hides it under changed authorization",async()=>{
 let now=T,epoch=0;const data=new Map(),kv=new Map();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),transaction:f=>f(store)};
 const env={MEMORY:{get:async k=>structuredClone(kv.get(k)),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>({revokedBefore:epoch}),research:async()=>[],reflect:async()=>({success:true})};
 for(let i=0;i<4;i++){
  now=T+i*DAY+10*MIN;
  await advanceRuntime(env,store,{kind:"turn",id:"r"+i,user:i===3?"other":"plan my day",assistant:"Fixture reply"},epoch,opts);
 }
 now=T+4*DAY;kv.set("alfred-organizer-v1",[{kind:"task",title:"Fixture task",done:false,date:"2026-12-05"}]);
 const r=await advanceRuntime(env,store,{kind:"session",id:"prepare"},epoch,opts);
 assert.equal(r.view.anticipation.prepared.domain,"organizer");
 assert.match(describeRuntime(r.view,runtimeIntent("what have you prepared"),now),/Fixture task/);
 const dup=await advanceRuntime(env,store,{kind:"session",id:"prepare"},epoch,opts);
 assert.equal(dup.duplicate,true);assert.equal(dup.view.anticipation.metrics.issued,1);
 epoch=1;assert.equal((await readRuntimeMirror(env,epoch)).anticipation,null);
 const next=await advanceRuntime(env,store,{kind:"session",id:"prepare"},epoch,opts);
 assert.equal(next.view.anticipation.prepared,null);assert.equal(data.get(RUNTIME_KEY).anticipation.days.length,0);
});
