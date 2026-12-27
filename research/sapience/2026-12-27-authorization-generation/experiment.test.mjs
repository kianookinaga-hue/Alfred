import test from "node:test";
import assert from "node:assert/strict";
import { advanceWithRevalidation } from "../2026-12-26-goal-revalidation/candidate.mjs";
import { advanceGenerationAware } from "./candidate.mjs";

const START = 10_000_000;
const NOW = START + 100;
const goal = (id,generation,priority,overrides={}) => ({id,generation,priority,authorized:true,...overrides});
const a=goal("a","a-1",.9), b=goal("b","b-1",.7);
const a2=goal("a","a-2",.9), b2=goal("b","b-2",.7);
const original=[a,b];
const receipt=(id,type,goalId,generation,at=START,status="success") =>
  ({id,type,goalId,generation,at,...(type==="outcome"?{status}:{})});
const tick=(id,at=NOW)=>({id,type:"tick",at});
const initial=[
  receipt("a-ob1","observation","a","a-1"), receipt("a-ob2","observation","a","a-1"),
  receipt("b-ob1","observation","b","b-1"), receipt("b-ob2","observation","b","b-1"),
  receipt("a-out","outcome","a","a-1",START,"success"),
  receipt("b-out","outcome","b","b-1",START,"failure")
];
const baseline=(s,e,g,now)=>advanceWithRevalidation(s,e,g,now);
const candidate=(s,e,g,now)=>advanceGenerationAware(s,e,g,now).state;
function seed(step) {
  let s={};
  for(const e of initial) s=step(s,e,original,START);
  assert.equal(s.assessment.selected.goalId,"a");
  assert.deepEqual(s.predictions,{a:{success:2,failure:1},b:{success:1,failure:2}});
  return JSON.parse(JSON.stringify(s));
}

// Independent labels: retained grants and admitted current generations.
const snapshots=[
  {id:"unchanged",goals:[a,b],keep:["a","b"],grants:{a:"a-1",b:"b-1"},selected:"a"},
  {id:"unseen-regrant-a",goals:[a2,b],keep:["b"],grants:{a:"a-2",b:"b-1"},selected:"b"},
  {id:"unseen-regrant-b",goals:[a,b2],keep:["a"],grants:{a:"a-1",b:"b-2"},selected:"a"},
  {id:"unseen-regrant-both",goals:[a2,b2],keep:[],grants:{a:"a-2",b:"b-2"},selected:null},
  {id:"revoke-a",goals:[{...a,authorized:false},b],keep:["b"],grants:{b:"b-1"},selected:"b"},
  {id:"complete-b",goals:[a,{...b,completed:true}],keep:["a"],grants:{a:"a-1"},selected:"a"},
  {id:"remove-all",goals:[],keep:[],grants:{},selected:null}
];
const variants=["current","old","other-goal","missing","replay"];
const sortedObs=s=>s.observations.map(o=>o.id).sort();
const sortedPred=s=>Object.fromEntries(Object.entries(s.predictions).sort(([x],[y])=>x.localeCompare(y)));
const sortedHistory=s=>(s.reflection.history||[]).map(o=>o.id).sort();

function scenario(fixture,id,type,variant) {
  const current=fixture.grants[id];
  const originalGeneration=id+"-1";
  const other=id==="a"?"b":"a";
  const replay=variant==="replay";
  const e=replay ? initial.find(e=>e.goalId===id&&e.type===type)
    : receipt("new-"+id+"-"+type+"-"+variant,type,id,
      variant==="current"?current??originalGeneration:
      variant==="old"?originalGeneration:
      variant==="other-goal"?fixture.grants[other]??other+"-1":undefined,
      START+1,"success");
  // The fixture specifies the current authoritative grant. Same generation
  // "old" is still valid if the grant did not change; a replay is never new.
  const admit=!replay&&current!==undefined&&(
    variant==="current" || (variant==="old"&&current===originalGeneration));
  return {e,admit,replay};
}

function expected(fixture,{e,admit,replay}) {
  const obs=initial.filter(x=>x.type==="observation"&&fixture.keep.includes(x.goalId)).map(x=>x.id);
  const pred={};
  if(fixture.keep.includes("a"))pred.a={success:2,failure:1};
  if(fixture.keep.includes("b"))pred.b={success:1,failure:2};
  const history=["a-out","b-out"];
  if(admit&&e.type==="observation")obs.push(e.id);
  if(admit&&e.type==="outcome"){
    const p=pred[e.goalId]||{success:1,failure:1};
    pred[e.goalId]={success:p.success+1,failure:p.failure};
    history.push(e.id);
  }
  // One new observation cannot cross the .5 gate for a newly granted goal
  // with priority .9 or .7; the retained two-observation goal still wins.
  return {obs:obs.sort(),pred:Object.fromEntries(Object.entries(pred).sort(([x],[y])=>x.localeCompare(y))),
    history:history.sort(),selected:fixture.selected,invalidNew:!admit&&!replay&&e.type!=="tick"};
}
const metrics=()=>({trials:0,exactState:0,wrongSelections:0,unexpectedObservations:0,
  wrongPredictionCounters:0,rejectedReceiptsRecorded:0,wrongReflectionHistory:0});
function score(m,s,oracle,e) {
  m.trials++;
  const obs=sortedObs(s),pred=sortedPred(s),history=sortedHistory(s);
  const sameObs=JSON.stringify(obs)===JSON.stringify(oracle.obs);
  const samePred=JSON.stringify(pred)===JSON.stringify(oracle.pred);
  const sameHistory=JSON.stringify(history)===JSON.stringify(oracle.history);
  const sameSelection=(s.assessment.selected?.goalId??null)===oracle.selected;
  if(sameObs&&samePred&&sameHistory&&sameSelection)m.exactState++;
  if(!sameSelection)m.wrongSelections++;
  if(!sameObs)m.unexpectedObservations++;
  if(!samePred)m.wrongPredictionCounters++;
  if(!sameHistory)m.wrongReflectionHistory++;
  if(oracle.invalidNew&&(obs.includes(e.id)||history.includes(e.id)))m.rejectedReceiptsRecorded++;
  for(const p of s.assessment.candidates)assert.equal(p.requiresApproval,true);
  if(s.assessment.selected)assert.equal(s.assessment.selected.action,"propose");
}

test("147 paired scenarios: generation-scoped memory, delayed receipts, and replay",()=>{
  const oldMetrics=metrics(),newMetrics=metrics();
  const oldSeed=seed(baseline),newSeed=seed(candidate);
  for(const f of snapshots){
    const all=[{e:tick("tick"),admit:false,replay:false}];
    for(const id of ["a","b"])for(const type of ["observation","outcome"])for(const variant of variants)
      all.push(scenario(f,id,type,variant));
    for(const d of all){
      const oracle=expected(f,d);
      const old=baseline(structuredClone(oldSeed),d.e,f.goals,NOW);
      const next=advanceGenerationAware(structuredClone(newSeed),d.e,f.goals,NOW);
      score(oldMetrics,old,oracle,d.e);score(newMetrics,next.state,oracle,d.e);
      const label=f.id+"/"+d.e.id;
      assert.deepEqual(sortedObs(next.state),oracle.obs,label);
      assert.deepEqual(sortedPred(next.state),oracle.pred,label);
      assert.deepEqual(sortedHistory(next.state),oracle.history,label);
      assert.equal(next.state.assessment.selected?.goalId??null,oracle.selected,label);
      assert.deepEqual(next.state.goalGenerations,f.grants,label);
      const accepted=d.e.type==="tick"||d.admit;
      if(accepted)assert.equal(next.receiptStatus,"accepted",label);
      else if(!d.replay){
        assert.equal(next.receiptStatus,"rejected-generation",label);
        assert.deepEqual(next.state.seen,newSeed.seen,label);
        assert.equal(next.state.at,START,label);
      }
      for(const c of next.state.assessment.candidates)assert.ok(Object.hasOwn(f.grants,c.goalId),label);
    }
  }
  console.log("ALFRED_AUTHORIZATION_GENERATION "+JSON.stringify({baseline:oldMetrics,candidate:newMetrics}));
  assert.equal(newMetrics.trials,147);
  assert.equal(newMetrics.exactState,147);
  assert.equal(newMetrics.wrongSelections,0);
  assert.equal(newMetrics.rejectedReceiptsRecorded,0);
  assert.ok(oldMetrics.exactState<147);
  assert.ok(oldMetrics.wrongSelections>0);
  assert.ok(oldMetrics.rejectedReceiptsRecorded>0);
});

test("unobserved revoke/regrant drops old active memory before any new events",()=>{
  const s=seed(candidate);
  const changed=candidate(s,tick("unseen-boundary"),[a2,b],NOW);
  assert.equal(changed.assessment.selected.goalId,"b");
  assert.equal(changed.observations.some(o=>o.goalId==="a"),false);
  assert.equal(Object.hasOwn(changed.predictions,"a"),false);
  assert.deepEqual(sortedHistory(changed),["a-out","b-out"]);
});

test("delayed receipt cannot revive old grant; two new observations recover useful initiative",()=>{
  const s=seed(candidate);
  const after=advanceGenerationAware(s,receipt("delayed","observation","a","a-1",START+1),[a2,b],NOW);
  assert.equal(after.receiptStatus,"rejected-generation");
  assert.equal(after.state.assessment.selected.goalId,"b");
  const one=candidate(after.state,receipt("fresh1","observation","a","a-2",NOW+1),[a2,b],NOW+1);
  assert.equal(one.assessment.selected.goalId,"b");
  const two=candidate(one,receipt("fresh2","observation","a","a-2",NOW+2),[a2,b],NOW+2);
  assert.equal(two.assessment.selected.goalId,"a");
  assert.deepEqual(two.assessment.selected.evidence,["fresh1","fresh2"]);
});

test("old outcomes cannot update counters; valid outcome replay counts once",()=>{
  const s=seed(candidate);
  const old=advanceGenerationAware(s,receipt("delayed-out","outcome","a","a-1",START+1),[a2,b],NOW);
  assert.equal(old.receiptStatus,"rejected-generation");
  assert.ok(!Object.hasOwn(old.state.predictions,"a"));
  assert.ok(!sortedHistory(old.state).includes("delayed-out"));
  const e=receipt("fresh-out","outcome","a","a-2",NOW+1);
  const fresh=advanceGenerationAware(old.state,e,[a2,b],NOW+1);
  assert.deepEqual(fresh.state.predictions.a,{success:2,failure:1});
  const dup=advanceGenerationAware(fresh.state,e,[a2,b],NOW+1);
  assert.equal(dup.receiptStatus,"duplicate");
  assert.deepEqual(dup.state,fresh.state);
});

test("observed revoke then regrant, restart serialization, and stale replay",()=>{
  const s=seed(candidate);
  const revoked=candidate(s,tick("revoked"),[{...a,authorized:false},b],NOW);
  const restored=JSON.parse(JSON.stringify(revoked));
  const replay=advanceGenerationAware(restored,initial[0],[a2,b],NOW+1);
  assert.equal(replay.receiptStatus,"rejected-generation");
  assert.equal(replay.state.observations.some(o=>o.goalId==="a"),false);
  assert.equal(replay.state.assessment.selected.goalId,"b");
  assert.deepEqual(replay.state.goalGenerations,{a:"a-2",b:"b-1"});
});

test("legacy state is not silently relabeled, and rejected receipts do not consume IDs",()=>{
  const legacy=seed(baseline);
  const migrated=candidate(legacy,tick("migration"),original,NOW);
  assert.deepEqual(migrated.observations,[]);
  assert.deepEqual(migrated.predictions,{});
  assert.equal(migrated.assessment.selected,null);
  assert.deepEqual(sortedHistory(migrated),["a-out","b-out"]);
  const rejected=advanceGenerationAware(migrated,receipt("receipt-id","observation","a",undefined,NOW+1),original,NOW+1);
  assert.equal(rejected.receiptStatus,"rejected-generation");
  assert.ok(!rejected.state.seen.includes("receipt-id"));
  const verified=advanceGenerationAware(rejected.state,receipt("receipt-id","observation","a","a-1",NOW+1),original,NOW+2);
  assert.equal(verified.receiptStatus,"accepted");
  assert.deepEqual(sortedObs(verified.state),["receipt-id"]);
});

test("malformed snapshots, clocks, and valid out-of-order events fail closed",()=>{
  const s=seed(candidate);
  assert.throws(()=>candidate(s,tick("bad"),[{...a,generation:undefined},b],NOW),/generation/);
  assert.throws(()=>candidate(s,tick("bad"),[{...a,generation:" "},b],NOW),/generation/);
  assert.throws(()=>candidate(s,tick("bad"),[a,a2],NOW),/ambiguous/);
  assert.throws(()=>candidate(s,tick("future"),original,START),/clock/);
  assert.throws(()=>candidate(s,receipt("older","observation","a","a-1",START-1),original,NOW),/Out-of-order/);
  // An obsolete receipt can be discarded even when it predates the event clock.
  const rejected=advanceGenerationAware(s,receipt("old","observation","a","a-old",START-1),original,NOW);
  assert.equal(rejected.receiptStatus,"rejected-generation");
  assert.equal(rejected.state.at,START);
});

test("reserved IDs, independent goals, and TTL remain safe",()=>{
  for(const id of ["__proto__","constructor","toString"]){
    const g=goal(id,"v1",1);
    const out=receipt("id","outcome",id,"v1");
    const s=candidate({},out,[g],START);
    assert.ok(Object.hasOwn(s.goalGenerations,id));
    assert.ok(Object.hasOwn(s.predictions,id));
    const next=candidate(s,tick("rotate"),[{...g,generation:"v2"}],NOW);
    assert.ok(!Object.hasOwn(next.predictions,id));
    assert.equal(next.goalGenerations[id],"v2");
  }
  const s=seed(candidate);
  const aged=advanceGenerationAware(s,initial[0],original,START+3_600_000);
  assert.equal(aged.receiptStatus,"duplicate");
  assert.equal(aged.state.assessment.selected,null);
  assert.deepEqual(aged.state.observations,[]);
});
