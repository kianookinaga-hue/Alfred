import test from "node:test";
import assert from "node:assert/strict";
import { advanceReplaySafe,newCheckpoint } from "../2026-12-28-replay-checkpoint/candidate.mjs";
import { assessIndependentEvidence } from "../2026-12-29-evidence-lineage/candidate.mjs";
import { assessContestedClaim,rootMajority,MIN_MARGIN } from "./candidate.mjs";

const NOW=10_000_000, RECEIPT=NOW-1, ORIGIN=NOW-100, TTL=3_600_000;
const STREAM="synthetic-claim-stream";
const goal={id:"g",claimId:"binary-claim-v1",generation:"g-v1",priority:.9,authorized:true};
const goals=[goal];
function build(roots,{reverse=false}={}){
  let events=[],attestations=[];
  for(const [i,root] of roots.entries()){
    const copies=root.copies??1;
    for(let j=0;j<copies;j++){
      const e={id:"receipt-"+i+"-"+j,type:"observation",goalId:goal.id,generation:goal.generation,at:RECEIPT};
      events.push(e);
      if(root.missing)continue;
      const stance=root.conflict&&j===copies-1?(root.sign==="supports"?"opposes":"supports"):root.sign;
      attestations.push({observationId:e.id,goalId:e.goalId,generation:e.generation,rootId:"root-"+i,
        receiptAt:e.at,originAt:root.originAt??ORIGIN,claimId:goal.claimId,stance,...root.override});
    }
  }
  if(reverse){events.reverse();attestations.reverse();}
  let cp=newCheckpoint(STREAM);
  for(const [i,e] of events.entries())
    cp=advanceReplaySafe(cp,{stream:STREAM,seq:i+1,event:e},goals,NOW).checkpoint;
  cp=advanceReplaySafe(cp,{stream:STREAM,seq:events.length+1,event:{id:"tick",type:"tick",at:NOW}},goals,NOW).checkpoint;
  return {cognition:cp.cognition,attestations};
}
const assess=(x,current=goals,now=NOW)=>assessContestedClaim(x.cognition,x.attestations,current,goal.id,now);
function rng(seed){
  let x=seed>>>0;
  return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/2**32;};
}
const opposite=x=>x==="supports"?"opposes":"supports";
const integer=(rand,n)=>Math.floor(rand()*n);
const metrics=()=>({trials:0,answered:0,correct:0,incorrect:0,abstained:0});
function score(m,decision,truth){
  m.trials++;
  if(decision==="abstain"){m.abstained++;return;}
  m.answered++;
  if(decision===truth)m.correct++;else m.incorrect++;
}
function summarize(m){
  return {...m,coverage:+(m.answered/m.trials).toFixed(4),
    selectiveAccuracy:m.answered?+(m.correct/m.answered).toFixed(4):null};
}

// Truth is generated independently of the controller and is never provided to it.
// The threshold is fixed, not fitted to any of these four stress distributions.
const regimes=[
  {name:"nominal-independent",q:.75,commonWrong:0,seed:0x231adc81},
  {name:"weak-independent",q:.60,commonWrong:0,seed:0x82b6cda2},
  {name:"strong-independent",q:.90,commonWrong:0,seed:0xa7e2096b},
  {name:"common-cause-shift",q:.85,commonWrong:.25,seed:0x198da769}
];
test("2400 seeded truth-labeled trials: selective accuracy and coverage versus matched-root majority",()=>{
  assert.equal(MIN_MARGIN,2);
  const all={positiveOnlyProxy:metrics(),majority:metrics(),candidate:metrics()};
  const byRegime={};let allWithheldCorrect=0,allNominalBrier=0;
  for(const reg of regimes){
    const rand=rng(reg.seed),results={positiveOnlyProxy:metrics(),majority:metrics(),candidate:metrics()};
    let withheldCorrect=0,brier=0;
    for(let trial=0;trial<600;trial++){
      const truth=rand()<.5?"supports":"opposes";
      const commonWrong=rand()<reg.commonWrong;
      const n=1+integer(rand,7);
      const roots=[];
      for(let i=0;i<n;i++){
        const sign=commonWrong||rand()>=reg.q?opposite(truth):truth;
        const copies=1+integer(rand,3),missing=rand()<.10;
        const conflict=copies>1&&rand()<.08;
        roots.push({sign,copies,missing,conflict});
      }
      const x=build(roots,{reverse:trial%2===1});
      const old=assessIndependentEvidence(x.cognition,x.attestations,goals,NOW);
      // Prior initiative scoring does not classify truth; this mapping is an
      // explicitly weak positive-only proxy, not a matched-information baseline.
      const positive=old.assessment.selected?.goalId===goal.id?"supports":"abstain";
      const next=assess(x),majority=rootMajority(next);
      const oracle=roots.filter(r=>!r.missing&&!r.conflict);
      assert.equal(next.supports,oracle.filter(r=>r.sign==="supports").length);
      assert.equal(next.opposes,oracle.filter(r=>r.sign==="opposes").length);
      assert.equal(next.requiresApproval,true);assert.equal(next.action,"none");
      if(next.verdict!=="abstain")assert.equal(next.verdict,majority);
      const decisions={positiveOnlyProxy:positive,majority,candidate:next.verdict};
      for(const k of Object.keys(decisions)){
        score(results[k],decisions[k],truth);score(all[k],decisions[k],truth);
      }
      if(next.verdict==="abstain"&&majority===truth)withheldCorrect++;
      const nominal=1/(1+Math.exp(-next.nominalLogOdds));
      brier+=(nominal-(truth==="supports"?1:0))**2;
    }
    allWithheldCorrect+=withheldCorrect;allNominalBrier+=brier;
    byRegime[reg.name]={...Object.fromEntries(Object.entries(results).map(([k,m])=>[k,summarize(m)])),
      correctMajorityAnswersWithheld:withheldCorrect,nominalBrier:+(brier/600).toFixed(4)};
  }
  const output={overall:Object.fromEntries(Object.entries(all).map(([k,m])=>[k,summarize(m)])),
    byRegime,correctMajorityAnswersWithheld:allWithheldCorrect,nominalBrier:+(allNominalBrier/2400).toFixed(4)};
  console.log("ALFRED_CONTESTED_CLAIM "+JSON.stringify(output));
  assert.equal(all.candidate.trials,2400);
  assert.ok(all.candidate.answered<all.majority.answered);
  assert.equal(all.majority.correct-all.candidate.correct,allWithheldCorrect);
  // No assertion of a universal accuracy win or calibrated confidence under shift.
});

test("balanced contradictory evidence and a one-vote margin cause abstention",()=>{
  for(const signs of [["supports","opposes"],["supports","supports","opposes"],["opposes"]]){
    const n=assess(build(signs.map(sign=>({sign}))));
    assert.equal(n.verdict,"abstain");
  }
  for(const sign of ["supports","opposes"]){
    const n=assess(build([{sign},{sign}]));
    assert.equal(n.verdict,sign);assert.equal(n.action,"none");
  }
});

test("correlated receipt copies cannot increase margin, and conflicting aliases lose one root",()=>{
  const single=assess(build([{sign:"supports",copies:9}]));
  assert.equal(single.supports,1);assert.equal(single.verdict,"abstain");
  const conflict=assess(build([{sign:"supports",copies:3,conflict:true},{sign:"supports"}]));
  assert.equal(conflict.ambiguousRoots,1);assert.equal(conflict.supports,1);
  assert.equal(conflict.verdict,"abstain");
  const pair=assess(build([{sign:"supports",copies:3},{sign:"supports"}]));
  assert.equal(pair.verdict,"supports");
});

test("old root time, missing lineage, wrong claim and unknown stance cannot become support",()=>{
  const n=assess(build([
    {sign:"supports",missing:true},{sign:"supports",originAt:NOW-TTL},
    {sign:"supports",override:{claimId:"different"}},{sign:"supports",override:{stance:"unclear"}}
  ]));
  assert.equal(n.supports,0);assert.equal(n.opposes,0);assert.equal(n.ambiguousRoots,2);
  assert.equal(n.verdict,"abstain");
});

test("permission changes and claim binding are rechecked; no baseline fallback",()=>{
  const x=build([{sign:"supports"},{sign:"supports"}]);
  assert.equal(assess(x).verdict,"supports");
  for(const snapshot of [[],[{...goal,authorized:false}],[{...goal,completed:true}],[{...goal,generation:"next"}]])
    assert.equal(assess(x,snapshot).verdict,"abstain");
  assert.equal(assess(x,[{...goal,claimId:"new-claim"}]).verdict,"abstain");
  assert.throws(()=>assess(x,[{...goal,claimId:undefined}]),/claim/);
});

test("malformed or contradictory matching records do not pass; order and repeated copies harmless",()=>{
  const x=build([{sign:"supports"},{sign:"supports"}]);
  const before=JSON.stringify(x);
  const copy={...x,attestations:[...x.attestations,x.attestations[0]]};
  assert.deepEqual(assess(copy),assess(x));
  const ambiguous={...x,attestations:[...x.attestations,{...x.attestations[0],stance:"opposes"}]};
  assert.equal(assess(ambiguous).ambiguousRoots,1);
  assert.equal(assess(ambiguous).verdict,"abstain");
  assert.deepEqual(assess({...ambiguous,attestations:[...ambiguous.attestations].reverse()}),assess(ambiguous));
  assert.equal(JSON.stringify(x),before);
  assert.throws(()=>assess(x,goals,NOW-1),/inputs/);
});

test("decision remains read-only and confidence assumptions do not prevent confidently wrong consensus",()=>{
  const x=build([{sign:"opposes"},{sign:"opposes"},{sign:"opposes"}]);
  const n=assess(x);
  // Synthetic ground truth is deliberately 'supports': all three roots are wrong.
  assert.equal(n.verdict,"opposes");
  assert.equal(n.action,"none");assert.equal(n.requiresApproval,true);
  assert.ok(n.nominalLogOdds<0);
});
