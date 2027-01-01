import test from "node:test";
import assert from "node:assert/strict";
import {advanceContinuousCore,recordContinuousOutcome,continuousCoreView,continuousCoreContext,describeContinuousCore} from "../continuous-core.mjs";
import {advanceRuntime,readRuntimeMirror,runtimeStatus,runtimeIntent,describeRuntime,RUNTIME_KEY} from "../persistent-runtime.js";
const T=Date.parse("2026-12-18T13:00:00-10:00"),MIN=60000,HOUR=60*MIN;
const plan={tasks:[{title:"Private task"}],conflicts:["13:00"]};
const world=(now)=>({diagnostics:{state:"review-required",checkedAt:now,failed:["memory-read"]},organizer:{tasks:1,appointments:2,conflicts:1},desktop:{state:"stale",lastSync:now-5*MIN},memory:{history:0}});
const step=(s,now,extra={})=>advanceContinuousCore(s,{now,world:world(now),plan,readErrors:0,...extra});
test("V28 prioritises evidence, completes at most one read-only job per minute and preserves pending goals",()=>{
 let s=step(null,T);
 assert.equal(s.selected,"diagnostic");assert.equal(s.goals.diagnostic.status,"reviewed");assert.equal(s.goals.conflict.status,"pending");
 assert.equal(s.metrics.reviews,1);assert.equal(s.receipts[0].detail,1);
 s=step(s,T+100);assert.equal(s.metrics.deferred,1);assert.equal(s.metrics.reviews,1);
 s=step(s,T+MIN);assert.equal(s.selected,"conflict");
 s=step(s,T+2*MIN);assert.equal(s.selected,"tasks");
 assert.equal(s.metrics.reviews,3);assert.equal(s.goals.diagnostic.status,"reviewed");
 const v=continuousCoreView(s,T+2*MIN);
 assert.equal(v.consciousnessClaim,false);assert.ok(v.goals.every(g=>g.requiresApprovalForChanges));assert.doesNotMatch(JSON.stringify(s),/Private task/);
 assert.match(continuousCoreContext(v,T+2*MIN),/not a resolved issue/);
 assert.match(describeContinuousCore(v,"core-review",T+2*MIN),/made no external change/);
});
test("V28 unknown evidence never resolves a goal; independently observed clear conditions do",()=>{
 let s=step(null,T);
 s=step(s,T+MIN,{world:{}});assert.equal(s.goals.diagnostic.status,"blocked");assert.equal(s.metrics.resolved,0);
 const next={diagnostics:{state:"passed",checkedAt:T+2*MIN,failed:[]},organizer:{tasks:0,appointments:0,conflicts:0},desktop:{state:"connected",lastSync:T+2*MIN}};
 s=step(s,T+2*MIN,{world:next});
 assert.equal(s.goals.diagnostic.status,"resolved");assert.equal(s.goals.conflict.status,"resolved");assert.equal(s.goals.tasks.status,"resolved");assert.equal(s.goals.desktop.status,"resolved");
 assert.equal(s.metrics.resolved,4);
 s=step(s,T+3*MIN,{world:next});assert.equal(s.metrics.resolved,4);
 s=step(s,T+4*MIN);assert.equal(s.goals.diagnostic.status,"reviewed");assert.equal(s.metrics.reviews,2);
});
test("V28 inconsistent data cannot produce completion and retry is bounded",()=>{
 const w={organizer:{tasks:2,appointments:0,conflicts:0}};
 let s=step(null,T,{world:w,plan:{tasks:[],conflicts:[]}});
 assert.equal(s.goals.tasks.status,"blocked");assert.equal(s.metrics.inconclusive,1);assert.equal(s.receipts[0].outcome,"inconclusive");
 s=step(s,T+MIN,{world:w,plan:{tasks:[{},{}],conflicts:[]}});
 assert.equal(s.metrics.reviews,0);
 s=step(s,T+5*MIN,{world:w,plan:{tasks:[{},{}],conflicts:[]}});
 assert.equal(s.metrics.reviews,1);
});
test("V28 fresh owner correction and failed-source review are bounded evidence, not verified errors",()=>{
 const w={memory:{history:0}};
 let s=step(null,T,{world:w,readErrors:2,workspace:{feedback:{category:"action",at:T}}});
 assert.equal(s.selected,"source");assert.equal(s.receipts[0].detail,2);
 s=step(s,T+MIN,{world:w,readErrors:0,workspace:{feedback:{category:"action",at:T}}});
 assert.equal(s.goals.source.status,"resolved");assert.equal(s.selected,"correction");
 s=step(s,T+36*MIN,{world:w,readErrors:0,workspace:{feedback:{category:"action",at:T}}});
 assert.equal(s.goals.correction.status,"expired");assert.equal(s.metrics.resolved,1);
 assert.equal(continuousCoreView(s,T+72*MIN),null);
});
test("V28 background receipts record trusted completion vs unavailability without updating snapshot time",()=>{
 let s=step(null,T);
 s=recordContinuousOutcome(s,{kind:"research",status:"unavailable",now:T+MIN});
 s=recordContinuousOutcome(s,{kind:"reflection",status:"completed",now:T+MIN});
 assert.equal(s.at,T);assert.equal(s.metrics.backgroundUnavailable,1);assert.equal(s.metrics.backgroundCompleted,1);
 s=step(s,T+2*MIN);
 assert.equal(s.metrics.backgroundCompleted,1);
 assert.equal(recordContinuousOutcome(s,{kind:"send-message",status:"completed",now:T+3*MIN}),s);
 assert.equal(step(s,T+MIN),s);
});
test("V28 unchanged evidence doesn't repeatedly run work; receipts and keys bounded",()=>{
 let s=step(null,T);
 const w={organizer:{tasks:1,appointments:0,conflicts:0}};
 for(let i=1;i<200;i++)s=step(s,T+i*MIN,{world:w,plan:{tasks:[{}],conflicts:[]}});
 assert.equal(s.metrics.reviews,2);
 for(let i=200;i<240;i++)s=step(s,T+i*MIN,{world:w,hashes:{organizer:i.toString(16).padStart(64,"0")},plan:{tasks:[{}],conflicts:[]}});
 assert.equal(s.receipts.length,16);assert.ok(Object.keys(s.goals).length<=6);
});
test("V28 runtime responds to trusted events, retains V27, deduplicates and hides stale authorization",async()=>{
 let now=T,epoch=0,locked=false,reads=0,providers=0,queue=Promise.resolve();const data=new Map(),kv=new Map();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),transaction:f=>{const p=queue.then(()=>f(store));queue=p.catch(()=>{});return p;}};
 const env={MEMORY:{get:async k=>{reads++;return structuredClone(kv.get(k));},put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>({revokedBefore:epoch,locked}),research:async()=>{providers++;return []},reflect:async()=>{providers++;return {success:true}}};
 kv.set("alfred-organizer-v1",[{kind:"task",title:"Fixture task",date:"2026-12-18",done:false}]);
 const fire=(event)=>advanceRuntime(env,store,event,epoch,opts);
 const r=await fire({kind:"session",id:"first"});
 assert.equal(r.view.continuousCore.goals[0].id,"tasks");assert.equal(r.view.continuousCore.metrics.reviews,1);assert.equal(providers,0);
 assert.ok(r.view.anticipation);assert.match(describeRuntime(r.view,runtimeIntent("show me your latest internal review"),now),/Fixture task/);
 const duplicate=await fire({kind:"session",id:"first"});assert.equal(duplicate.duplicate,true);assert.equal(duplicate.view.continuousCore.metrics.cycles,1);
 now+=MIN;const d=await fire({kind:"organizer",id:"clear",rows:[]});assert.equal(d.view.continuousCore.goals[0].status,"resolved");
 // No mutation of actual organizer from internal work.
 assert.equal(kv.get("alfred-organizer-v1")[0].done,false);
 epoch=1;assert.equal((await readRuntimeMirror(env,epoch)).continuousCore,null);assert.equal((await runtimeStatus(store,epoch)).continuousCore,null);
 now+=MIN;const next=await fire({kind:"session",id:"first"});assert.equal(next.view.continuousCore.metrics.cycles,1);
 locked=true;const before=reads;assert.equal(await fire({kind:"session",id:"blocked"}),null);assert.equal(reads,before);
});
