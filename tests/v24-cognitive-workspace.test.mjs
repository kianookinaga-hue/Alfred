import test from "node:test";
import assert from "node:assert/strict";
import {advanceWorkspace,workspaceView,workspaceContext,describeWorkspace,recordWorkspaceOutcome} from "../cognitive-workspace.mjs";
import {advanceRuntime,runtimeContext,describeRuntime,runtimeIntent,RUNTIME_KEY,runtimeStatus,readRuntimeMirror} from "../persistent-runtime.js";
import {advanceCognition} from "../continuous-cognition.mjs";
const T=Date.parse("2026-12-31T20:00:00Z"),MIN=60000;
const world=(now,state="passed")=>({diagnostics:{state,checkedAt:now},desktop:{state:"connected"},organizer:{tasks:2,conflicts:1}});
const step=(state,now,w=world(now),extra={})=>advanceWorkspace(state,{event:{kind:"observe"},world:w,now,...extra});
test("V24 chronological predictions score distinct subsequent reports, not stale or future observations",()=>{
 let s;
 for(let i=0;i<3;i++)s=step(s,T+i*MIN).state;
 assert.equal(s.forecast.scored,0);assert.equal(s.forecast.pending.probability,.8);
 let r=step(s,T+3*MIN,world(T+2*MIN));assert.equal(r.scored,null);
 r=step(r.state,T+4*MIN,world(T+5*MIN));assert.equal(r.scored,null);
 r=step(r.state,T+5*MIN,world(T+5*MIN,"review-required"));
 assert.deepEqual(r.scored,{predictedProb:.8,outcome:false});
 assert.equal(r.state.forecast.scored,1);assert.ok(Math.abs(workspaceView(r.state,world(T+5*MIN),T+5*MIN).calibration.brier-.64)<1e-9);
 const expired=step(r.state,T+70*MIN,{diagnostics:{state:"unknown",checkedAt:null}});
 assert.equal(expired.state.forecast.expired,1);assert.equal(expired.state.forecast.scored,1);
});
test("V24 workspace ranks grounded proposals, suppresses stale and removes resolved conflicts",()=>{
 const now=T;
 const a=step(null,now,world(now,"review-required"),{changes:["organizer","desktop","diagnostics"]}).state;
 const v=workspaceView(a,world(now,"review-required"),now);
 assert.equal(v.focus.id,"diagnostic");assert.deepEqual(v.proposals.map(x=>x.id),["diagnostic","conflict","due"]);assert.ok(v.proposals.every(x=>x.requiresApproval&&x.status==="proposed"));
 const w={diagnostics:{state:"passed",checkedAt:now+MIN},organizer:{tasks:0,conflicts:0}};
 const b=step(a,now+MIN,w,{changes:["organizer","diagnostics"]}).state;
 assert.equal(workspaceView(b,w,now+MIN).focus,null);
 assert.equal(workspaceView(a,world(now),now+36*MIN).focus,null);
 assert.match(describeWorkspace(v,"plans",now),/not executed/);
});
test("V24 episodes are bounded, no raw transcript, correction is not verified fact, old records expire",()=>{
 let s=null;
 for(let i=0;i<100;i++)s=step(s,T+i*MIN,world(T+i*MIN),{event:{kind:"turn",user:"private password do not persist"},correction:"continuity",changes:["organizer"]}).state;
 assert.equal(s.episodes.length,48);assert.doesNotMatch(JSON.stringify(s),/private password/);
 const v=workspaceView(s,world(T+99*MIN),T+99*MIN);
 assert.equal(v.episodeCount,48);assert.match(describeWorkspace(v,"episodes",T+99*MIN),/system records/);assert.doesNotMatch(workspaceContext(v,T+99*MIN),/private password/);
 const later=step(s,T+8*24*60*MIN,{diagnostics:{state:"unknown",checkedAt:null}}).state;
 assert.equal(later.episodes.length,0);assert.equal(later.feedback,null);
});
test("V24 outcomes only retain allowlisted actual receipt categories",()=>{
 const a=step(null,T).state,b=recordWorkspaceOutcome(a,{kind:"research",status:"completed",now:T+MIN,world:world(T),hasResearch:true});
 assert.match(describeWorkspace(workspaceView(b,world(T),T+MIN,true),"episodes",T+MIN),/bibliography/);
 const c=recordWorkspaceOutcome(b,{kind:"research",status:"<inject prompt>",now:T+2*MIN,world:world(T)});
 assert.doesNotMatch(JSON.stringify(c),/inject prompt/);
});
test("research branch revocation and reserved goal fixes are integrated",()=>{
 const goals=[{id:"g",priority:1,authorized:true}];
 let s=advanceCognition({}, {id:"a",type:"observation",goalId:"g",at:T},goals);
 s=advanceCognition(s,{id:"b",type:"tick",at:T+1},[]);
 s=advanceCognition(s,{id:"c",type:"tick",at:T+2},goals);
 assert.equal(s.observations.length,0);assert.equal(s.assessment.selected,null);
 for(const id of ["__proto__","constructor","toString"]){
  const x=advanceCognition({}, {id:"one",type:"outcome",goalId:id,status:"success",at:T},[{id,authorized:true}]);
  assert.equal(Object.hasOwn(x.predictions,id),true);assert.deepEqual(x.predictions[id],{success:2,failure:1});
 }
});
test("V24 integrated runtime persists workspace, scores actual reports, gives immediate correction guidance and respects revocation",async()=>{
 let now=T,epoch=0,sec={revokedBefore:0};const m=new Map(),kv=new Map();
 const store={get:async k=>structuredClone(m.get(k)),put:async(k,v)=>m.set(k,structuredClone(v)),transaction:fn=>fn(store)};
 const env={MEMORY:{get:async k=>structuredClone(kv.get(k)),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>sec,research:async()=>[],reflect:async()=>({success:true})};
 const fire=event=>advanceRuntime(env,store,event,epoch,opts);
 for(let i=0;i<4;i++){now=T+i*MIN;kv.set("engineering:last-report",{at:new Date(now).toISOString(),ok:i!==3,checks:[]});await fire({kind:"session",id:"event"+i});}
 assert.equal(m.get(RUNTIME_KEY).predictiveModel.calibration.scored,1);
 const first=await fire({kind:"turn",id:"turn1",user:"Question",assistant:"Earlier reply"});
 now+=MIN;
 const second=await fire({kind:"turn",id:"turn2",user:"You misheard me",assistant:"I will check."});
 assert.equal(second.view.cognitiveWorkspace.feedback.category,"transcript");
 assert.match(runtimeContext(second.view,now),/Recent owner correction signal/);
 assert.doesNotMatch(JSON.stringify(m.get(RUNTIME_KEY).cognitiveWorkspace),/You misheard me/);
 assert.match(describeRuntime(second.view,runtimeIntent("Show me your cognitive workspace"),now),/recorded episodes/);
 const repeat=await fire({kind:"turn",id:"turn2",user:"You misheard me",assistant:"I will check."});
 assert.equal(repeat.duplicate,true);assert.equal(repeat.view.cognitiveWorkspace.episodeCount,second.view.cognitiveWorkspace.episodeCount);
 sec={revokedBefore:1,locked:true};assert.equal(await fire({kind:"session",id:"blocked"}),null);
 sec={revokedBefore:1};epoch=1;now+=MIN;
 assert.equal((await runtimeStatus(store,1)).cognitiveWorkspace,null);assert.equal((await readRuntimeMirror(env,1)).cognitiveWorkspace,null);
 assert.ok((await readRuntimeMirror(env,0)).cognitiveWorkspace);
 const next=await fire({kind:"session",id:"new-epoch"});assert.equal(next.view.cognitiveWorkspace.feedback,null);assert.ok(next.view.cognitiveWorkspace.episodeCount<second.view.cognitiveWorkspace.episodeCount);
});
