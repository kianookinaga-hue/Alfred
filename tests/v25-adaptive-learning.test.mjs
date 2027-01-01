import test from "node:test";
import assert from "node:assert/strict";
import {advanceWorkspace,workspaceView,workspaceContext,describeWorkspace} from "../cognitive-workspace.mjs";
import {adaptiveCuriosity,restoreLearning,issueForecast,scoreForecast} from "../adaptive-learning.mjs";
import {runtimeIntent,describeRuntime} from "../persistent-runtime.js";
const T=Date.UTC(2026,11,1),MIN=60000,DAY=86400000;
const step=(s,now,ok=true,extra={})=>advanceWorkspace(s,{now,event:{kind:"observe"},world:{diagnostics:{state:ok?"passed":"review-required",checkedAt:now}},...extra}).state;
test("V25 evaluates competitors only on forecasts issued before distinct verified outcomes",()=>{
 let s;
 for(let i=0;i<3;i++)s=step(s,T+i*MIN);
 const issued=structuredClone(s.forecast.pending);
 assert.equal(s.learning.compared,0);assert.equal(issued.probability,.8);
 assert.equal(issued.experts.history,.8);
 s=step(s,T+3*MIN,false,{world:{diagnostics:{state:"passed",checkedAt:T+2*MIN}}});
 assert.equal(s.learning.compared,0);
 s=step(s,T+4*MIN,false);
 assert.equal(s.learning.compared,1);
 for(const [id,p] of Object.entries(issued.experts)){assert.equal(s.learning.stats[id].n,1);assert.equal(s.learning.stats[id].loss,p*p);}
 assert.equal(s.learning.baselineError,issued.experts.history**2);
 s=step(s,T+65*MIN,false);
 assert.equal(s.learning.compared,1);assert.equal(s.forecast.expired,1);
});
test("V25 learns a competing strategy with chronological evidence and no extra inference",()=>{
 let s;for(let i=0;i<90;i++)s=step(s,T+i*MIN,i%2===0);
 const l=workspaceView(s,{},T+89*MIN).learning;
 assert.equal(l.compared,87);assert.equal(l.strategy,"transition");assert.ok(l.adaptiveBrier<l.baselineBrier);
 for(const x of l.strategies)assert.equal(x.scored,87);
 assert.ok(l.strategies.find(x=>x.id==="transition").recentBrier<l.strategies.find(x=>x.id==="history").recentBrier);
});
test("V25 migration preserves issued V24 forecast and backfills retained episodes once",()=>{
 let s;for(let i=0;i<3;i++)s=step(s,T+i*MIN);
 delete s.learning;delete s.forecast.pending.experts;delete s.forecast.pending.strategy;
 s=step(s,T+3*MIN,false);
 assert.equal(s.forecast.scored,1);assert.equal(s.learning.compared,0);
 assert.equal(workspaceView(s,{},T+3*MIN).learning.events,4);
 s=step(s,T+4*MIN,true);
 assert.equal(s.learning.compared,1);
 assert.equal(workspaceView(s,{},T+4*MIN).learning.events,5);
});
test("V25 consolidation is bounded to 30 days while short-term episodes still expire",()=>{
 let s;for(let i=0;i<40;i++)s=step(s,T+i*DAY,true,{event:{kind:"turn",user:"private password"},correction:"continuity"});
 const l=workspaceView(s,{},T+39*DAY).learning;
 assert.equal(l.days,30);assert.equal(l.events,90);assert.equal(l.feedback.continuity,7);assert.ok(s.episodes.length<48);
 assert.doesNotMatch(JSON.stringify(s),/private password/);
 s=step(s,T+70*DAY);
 assert.equal(workspaceView(s,{},T+70*DAY).learning.days,1);
});
test("V25 adapts proposed priorities and recurring correction guidance; research remains eligible-only",()=>{
 let s;const w={organizer:{tasks:8,conflicts:0}};
 for(let i=0;i<3;i++){
  const now=T+i*MIN;s=step(s,now,true,{world:w,event:{kind:"turn"},correction:"transcript"});
  const v=workspaceView(s,w,now);
  assert.equal(v.focus.id,i<2?"due":"correction");
  assert.ok(v.proposals.every(p=>p.requiresApproval&&p.status==="proposed"));
 }
 const now=T+2*MIN,v=workspaceView(s,w,now);
 assert.match(workspaceContext(v,now),/Repeated owner correction signal/);
 assert.equal(adaptiveCuriosity(s,[{topic:"memory"}],now),null);
 assert.equal(adaptiveCuriosity(s,[{topic:"memory"},{topic:"speech"}],now).topic,"speech");
 assert.equal(adaptiveCuriosity(s,[{topic:"speech"}],now+36*MIN),null);
 assert.equal(runtimeIntent("Alfred, show me your adaptive learning report"),"adaptive");
 assert.match(describeRuntime({cognitiveWorkspace:v},"adaptive",now),/typed system records/);
 assert.equal(v.consciousnessClaim,false);
});
test("V25 rejects invalid competitor receipts and does not learn without scored evidence",()=>{
 const l=restoreLearning(null,[],T),p=issueForecast(l,[true,true,false]);
 scoreForecast(l,{...p,experts:{...p.experts,neutral:NaN}},false);
 assert.equal(l.compared,0);
 assert.equal(l.stats.history.n,0);
});
