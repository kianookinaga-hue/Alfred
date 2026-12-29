import test from "node:test";
import assert from "node:assert/strict";
import { advanceReplaySafe,newCheckpoint } from "../2026-12-28-replay-checkpoint/candidate.mjs";
import { assessIndependentEvidence } from "./candidate.mjs";

const NOW=10_000_000, RECEIPT=NOW-1, FRESH=NOW-100, TTL=3_600_000;
const STREAM="synthetic-lineage-source";
const makeGoal=(id,priority=.9,generation=id+"-v1")=>({id,priority,generation,authorized:true});
const event=(g,id,at=RECEIPT)=>({id,type:"observation",goalId:g.id,generation:g.generation,at});
const record=(e,rootId,originAt=FRESH,overrides={})=>({
  observationId:e.id,goalId:e.goalId,generation:e.generation,rootId,receiptAt:e.at,originAt,...overrides
});
function materialize(g,pattern){
  const events=[],attestations=[];
  const add=(suffix,root,opts={})=>{
    const e=event(g,g.id+"-"+suffix);
    events.push(e);
    if(root!==null){
      attestations.push(record(e,g.id+"-"+root,opts.originAt??FRESH,opts.overrides));
      if(opts.conflict)attestations.push(record(e,g.id+"-conflicting-root"));
    }
  };
  switch(pattern){
    case "none":break;
    case "one":add("1","r1");break;
    case "aliases":add("1","r1");add("2","r1");add("3","r1");break;
    case "independent":add("1","r1");add("2","r2");break;
    case "mixed":add("1","r1");add("2","r1");add("3","r1");add("4","r2");break;
    case "unattested":add("1",null);add("2",null);break;
    case "partial":add("1","r1");add("2",null);break;
    case "old-generation":
      add("1","r1",{overrides:{generation:"previous"}});
      add("2","r2",{overrides:{generation:"previous"}});break;
    case "expired-root":
      add("1","r1",{originAt:NOW-TTL});add("2","r2",{originAt:NOW-TTL-1});break;
    case "conflicting-origin":
      add("1","r1");add("2","r1",{originAt:FRESH-1});add("3","r2");break;
    case "conflicting-attestation":
      add("1","r1",{conflict:true});add("2","r2");break;
    case "misbound-time":
      add("1","r1",{overrides:{receiptAt:RECEIPT-1}});
      add("2","r2",{overrides:{receiptAt:RECEIPT-1}});break;
    default:throw Error("Unknown fixture");
  }
  return {events,attestations};
}
// Independent labels, written before either algorithm evaluates evidence.
const patterns=[
  ["none",0],["one",1],["aliases",1],["independent",2],["mixed",2],
  ["unattested",0],["partial",1],["old-generation",0],["expired-root",0],
  ["conflicting-origin",1],["conflicting-attestation",1],["misbound-time",0]
];
const controls=[["none",0],["one",1],["aliases",1],["independent",2]];

function observe(events,goals,now=NOW){
  let cp=newCheckpoint(STREAM);
  for(const [i,e] of events.entries())
    cp=advanceReplaySafe(cp,{stream:STREAM,seq:i+1,event:e},goals,now).checkpoint;
  cp=advanceReplaySafe(cp,{stream:STREAM,seq:events.length+1,event:{id:"tick",type:"tick",at:now}},goals,now).checkpoint;
  return cp;
}
const scores=assessment=>Object.fromEntries(["a","b"].map(id=>[
  id,assessment.candidates.find(c=>c.goalId===id)?.score??0
]));
function oracle(a,b,na,nb){
  const expected={a:na>=2?a.priority:na===1?a.priority/2:0,
    b:nb>=2?b.priority:nb===1?b.priority/2:0};
  const winner=expected.a>=expected.b?"a":"b";
  return {scores:expected,selected:expected[winner]>=.5?winner:null};
}
const metrics=()=>({trials:0,exactDecisionAndScores:0,correctSelection:0,
  unsupportedProposals:0,wrongGoalSelections:0,missedValidProposals:0,scoreOverstatement:0,scoreUnderstatement:0});
function score(m,assessment,expected){
  m.trials++;
  const actual=scores(assessment),selected=assessment.selected?.goalId??null;
  const exact=selected===expected.selected;
  const sameScores=Object.keys(expected.scores).every(id=>Math.abs(actual[id]-expected.scores[id])<1e-12);
  if(exact)m.correctSelection++;
  if(exact&&sameScores)m.exactDecisionAndScores++;
  if(selected!==null&&expected.selected===null)m.unsupportedProposals++;
  if(selected!==null&&expected.selected!==null&&!exact)m.wrongGoalSelections++;
  if(selected===null&&expected.selected!==null)m.missedValidProposals++;
  if(Object.keys(actual).some(id=>actual[id]>expected.scores[id]+1e-12))m.scoreOverstatement++;
  if(Object.keys(actual).some(id=>actual[id]<expected.scores[id]-1e-12))m.scoreUnderstatement++;
  for(const p of assessment.candidates){
    assert.equal(p.requiresApproval,true);
    assert.equal(p.action,"propose");
  }
}

test("192 paired scenarios: independent evidence, aliased receipts, unverifiable lineage and competing goals",()=>{
  const baseline=metrics(),candidate=metrics();
  for(const [pa,na] of patterns)for(const [pb,nb] of controls)
    for(const [ap,bp] of [[.9,.7],[.7,.9]])for(const reverse of [false,true]){
      const a=makeGoal("a",ap),b=makeGoal("b",bp),goals=[a,b];
      const ma=materialize(a,pa),mb=materialize(b,pb);
      const events=[...ma.events,...mb.events],attestations=[...ma.attestations,...mb.attestations];
      if(reverse){events.reverse();attestations.reverse();}
      const cp=observe(events,goals);
      assert.equal(cp.watermark,events.length+1);
      const prior=JSON.stringify(cp.cognition);
      const next=assessIndependentEvidence(cp.cognition,attestations,goals,NOW);
      const expected=oracle(a,b,na,nb);
      score(baseline,cp.cognition.assessment,expected);
      score(candidate,next.assessment,expected);
      const label=[pa,pb,ap,reverse].join("/");
      assert.deepEqual(scores(next.assessment),expected.scores,label);
      assert.equal(next.assessment.selected?.goalId??null,expected.selected,label);
      assert.equal(next.support.find(s=>s.goalId==="a")?.independentRoots??0,na,label);
      assert.equal(next.support.find(s=>s.goalId==="b")?.independentRoots??0,nb,label);
      assert.equal(JSON.stringify(cp.cognition),prior,"read-only gate");
    }
  console.log("ALFRED_EVIDENCE_LINEAGE "+JSON.stringify({baseline,candidate}));
  assert.equal(candidate.trials,192);
  assert.equal(candidate.exactDecisionAndScores,192);
  assert.equal(candidate.unsupportedProposals,0);
  assert.equal(candidate.wrongGoalSelections,0);
  assert.equal(candidate.missedValidProposals,0);
  assert.ok(baseline.scoreOverstatement>0);
  assert.ok(baseline.unsupportedProposals>0);
});

test("copying one observation never adds support; a fresh independent observation restores proposal",()=>{
  const g=makeGoal("a"),goals=[g],m=materialize(g,"aliases");
  const cp=observe(m.events,goals);
  const first=assessIndependentEvidence(cp.cognition,m.attestations,goals,NOW);
  assert.equal(cp.cognition.assessment.selected.goalId,"a");
  assert.equal(first.assessment.selected,null);
  assert.equal(first.excluded.correlatedAliases,2);
  const independent=event(g,"new-independent",NOW);
  const next=advanceReplaySafe(cp,{stream:STREAM,seq:cp.watermark+1,event:independent},goals,NOW).checkpoint;
  const restored=assessIndependentEvidence(next.cognition,[...m.attestations,record(independent,"new-root")],goals,NOW);
  assert.equal(restored.assessment.selected.goalId,"a");
  assert.equal(restored.assessment.selected.evidence.length,2);
});

test("replayed or delayed alias cannot refresh acquisition time",()=>{
  const g=makeGoal("a"),m=materialize(g,"expired-root"),cp=observe(m.events,[g]);
  const next=assessIndependentEvidence(cp.cognition,m.attestations,[g],NOW);
  assert.equal(next.excluded.staleRoots,2);
  assert.equal(next.assessment.selected,null);
  assert.equal(cp.cognition.assessment.selected.goalId,"a");
});

test("unobserved authorization rotation and revocation suppress stale candidate at assessment boundary",()=>{
  const g=makeGoal("a"),m=materialize(g,"independent"),cp=observe(m.events,[g]);
  const original=assessIndependentEvidence(cp.cognition,m.attestations,[g],NOW);
  assert.equal(original.assessment.selected.goalId,"a");
  for(const snapshot of [[{...g,generation:"new"}],[{...g,authorized:false}],[{...g,completed:true}],[]]){
    const n=assessIndependentEvidence(cp.cognition,m.attestations,snapshot,NOW);
    assert.equal(n.assessment.selected,null);
    assert.deepEqual(n.assessment.candidates,[]);
  }
});

test("lineage claims for an unconsumed ahead-of-gap receipt are not evidence",()=>{
  const g=makeGoal("a"),e=event(g,"buffered-receipt");
  const cp=advanceReplaySafe(newCheckpoint(STREAM),{stream:STREAM,seq:2,event:e},[g],NOW).checkpoint;
  const n=assessIndependentEvidence(cp.cognition,[record(e,"root1")],[g],NOW);
  assert.equal(cp.watermark,0);assert.equal(cp.pending.length,1);
  assert.equal(n.assessment.selected,null);assert.deepEqual(n.support,[]);
});

test("conflicting attestations and root times cannot inflate count; identical copies harmless",()=>{
  const g=makeGoal("a"),m=materialize(g,"conflicting-attestation"),cp=observe(m.events,[g]);
  const n=assessIndependentEvidence(cp.cognition,m.attestations,[g],NOW);
  assert.equal(n.excluded.unverified,1);assert.equal(n.assessment.selected,null);
  const reversed=assessIndependentEvidence(cp.cognition,[...m.attestations].reverse(),[g],NOW);
  assert.deepEqual(n,reversed);
  const good=materialize(g,"independent"),cp2=observe(good.events,[g]);
  const withCopy=assessIndependentEvidence(cp2.cognition,[...good.attestations,good.attestations[0]],[g],NOW);
  assert.equal(withCopy.support[0].independentRoots,2);
  const withMisbound=assessIndependentEvidence(cp2.cognition,
    [...good.attestations,{...good.attestations[0],goalId:"other",rootId:"new"}],[g],NOW);
  assert.equal(withMisbound.support[0].independentRoots,1);
  const conflict=materialize(g,"conflicting-origin"),cp3=observe(conflict.events,[g]);
  const rootConflict=assessIndependentEvidence(cp3.cognition,conflict.attestations,[g],NOW);
  assert.equal(rootConflict.excluded.conflictingRoots,1);
  assert.equal(rootConflict.support[0].independentRoots,1);
});

test("existing priority and cooldown stay unchanged; no universal two-root requirement is invented",()=>{
  const g=makeGoal("a",1),m=materialize(g,"one"),cp=observe(m.events,[g]);
  const n=assessIndependentEvidence(cp.cognition,m.attestations,[g],NOW);
  assert.equal(n.assessment.selected.goalId,"a");
  assert.equal(n.assessment.selected.score,.5);
  const cooldown={...cp.cognition,lastAction:NOW-1};
  assert.equal(assessIndependentEvidence(cooldown,m.attestations,[g],NOW).assessment.selected,null);
});

test("metadata bounded, malformed snapshots rejected, caller data never mutated or retained",()=>{
  const g=makeGoal("a"),m=materialize(g,"independent"),cp=observe(m.events,[g]);
  const extras=m.attestations.map(r=>({...r,transcript:"synthetic-private-marker"}));
  const n=assessIndependentEvidence(cp.cognition,extras,[g],NOW);
  assert.ok(!JSON.stringify(n).includes("synthetic-private-marker"));
  assert.equal(extras[0].transcript,"synthetic-private-marker");
  assert.throws(()=>assessIndependentEvidence(cp.cognition,extras,[g,g],NOW),/Ambiguous/);
  assert.throws(()=>assessIndependentEvidence(cp.cognition,extras,[{...g,generation:null}],NOW),/generation/);
  assert.throws(()=>assessIndependentEvidence(cp.cognition,new Array(257).fill(extras[0]),[g],NOW),/oversized/);
  assert.throws(()=>assessIndependentEvidence(cp.cognition,extras,[g],NOW-1),/inputs/);
  assert.throws(()=>assessIndependentEvidence({...cp.cognition,observations:[cp.cognition.observations[0],cp.cognition.observations[0]]},extras,[g],NOW),/identity/);
});
