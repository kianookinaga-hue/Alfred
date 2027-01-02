import test from "node:test";
import assert from "node:assert/strict";
import {advanceUnified,unifiedView,unifiedInitiative,pulseEvent,cognitionIntent,describeUnified} from "../unified-cognition.mjs";
import {advanceRuntime,cleanRuntimeEvent,runtimeStatus,RUNTIME_KEY} from "../persistent-runtime.js";
const T=Date.parse("2027-01-01T12:00:00-10:00"),MIN=60000;
const world={organizer:{tasks:2,appointments:2,conflicts:1},desktop:{state:"connected",lastSync:T-1000},diagnostics:{state:"passed",checkedAt:T-1000},memory:{history:4,facts:1,notes:0}};
const input={world,core:{goals:[{id:"conflict",status:"pending"},{id:"tasks",status:"reviewed"}],lastReview:{goal:"tasks",at:T,outcome:"verified-review",detail:2}},workspace:{feedback:{at:T,category:"action"}},anticipation:{at:T,prepared:{domain:"organizer",expiresAt:T+MIN}},presence:{paused:false},event:{kind:"pulse"},now:T,readErrors:0,epoch:1};
test("one world model combines evidence, goals, feedback and checked review without claiming action",()=>{
 const s=advanceUnified(null,input),v=unifiedView(s,T);
 assert.equal(v.focus,"conflict");assert.equal(v.correction.category,"action");assert.equal(v.prediction.domain,"organizer");assert.equal(v.lastReview.externalAction,false);
 assert.equal(v.pulses,1);assert.equal(v.consciousnessClaim,false);assert.equal(v.goals[0].requiresOwnerApproval,true);
 assert.match(describeUnified(v),/not continuous sensory perception/);
 assert.equal(unifiedView(s,T+3*MIN).evidence.desktop.status,"stale");
 assert.equal(unifiedView(s,T+16*MIN).focus,null);
});
test("pulse has fixed dedupe slot, expires and cannot come from browser",()=>{
 assert.equal(pulseEvent(T,T+1000).id,pulseEvent(T+1,T+1000).id);
 assert.equal(pulseEvent(T,T-1),null);assert.equal(pulseEvent(T,T+6*MIN),null);
 assert.equal(cleanRuntimeEvent(pulseEvent(T,T),{client:true}),null);
 assert.equal(cognitionIntent("Alfred, pause background awareness"),"pause");
});
test("initiative is a fixed optional question, quiet-hour and epoch scoped, deduped",()=>{
 const unified=unifiedView(advanceUnified(null,input),T);
 const runtime={unified,workspaceEpoch:1,presence:{paused:false},voice:{announced:[]}};
 const q=unifiedInitiative(runtime,T,1);assert.match(q.text,/overlapping entries/);
 assert.equal(unifiedInitiative(runtime,T,2),null);assert.equal(unifiedInitiative(runtime,T+16*MIN,1),null);
 runtime.voice.announced=[q.id];assert.equal(unifiedInitiative(runtime,T,1),null);
 runtime.voice.announced=[];runtime.presence.paused=true;assert.equal(unifiedInitiative(runtime,T,1),null);
});
test("real runtime pulse only reads local records, persists deduped cycles and never invokes remote model/service",async()=>{
 const values=new Map([["alfred-organizer-v1",[]]]),state=new Map();
 const env={BATCOMPUTER_CORE:{fetch(){throw Error("Production service forbidden")}},MEMORY:{get:async k=>values.get(k),put:async(k,v)=>values.set(k,JSON.parse(v))}};
 const store={get:async k=>structuredClone(state.get(k)),put:async(k,v)=>state.set(k,structuredClone(v)),transaction:fn=>fn(store)};
 let now=T,epoch=1,calls=0;const options={clock:()=>now,security:async()=>({revokedBefore:epoch}),research:async()=>{calls++;throw Error("no research");},reflect:async()=>{calls++;throw Error("no model");}};
 const first=await advanceRuntime(env,store,pulseEvent(now,now),epoch,options);
 assert.equal(first.view.unified.pulses,1);assert.equal(calls,0);
 assert.equal((await advanceRuntime(env,store,pulseEvent(now,now),epoch,options)).duplicate,true);
 now+=5*MIN;const next=await advanceRuntime(env,store,pulseEvent(now,now),epoch,options);
 assert.equal(next.view.unified.pulses,2);assert.equal(calls,0);
 assert.equal((await runtimeStatus(store,2)).unified,null);
 const prior=state.get(RUNTIME_KEY);epoch=2;assert.equal(await advanceRuntime(env,store,pulseEvent(now,now),1,options),null);assert.deepEqual(state.get(RUNTIME_KEY),prior);
});
