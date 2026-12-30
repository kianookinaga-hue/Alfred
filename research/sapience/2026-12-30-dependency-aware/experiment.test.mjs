import test from "node:test";
import assert from "node:assert/strict";
import { advanceReplaySafe,newCheckpoint } from "../2026-12-28-replay-checkpoint/candidate.mjs";
import { assessContestedClaim } from "../2026-12-30-contested-claim/candidate.mjs";
import { assessDependencyAware } from "./candidate.mjs";
const NOW=10_000_000,TTL=3_600_000,STREAM="synthetic-dependencies";
const goal={id:"g",claimId:"claim",generation:"g-v1",priority:.9,authorized:true};
const goals=[goal];
const opposite=s=>s==="supports"?"opposes":"supports";
function build(roots,reverse=false){
  const events=[],attestations=[];
  for(const [i,r] of roots.entries()){
    for(let j=0;j<(r.copies??1);j++){
      const e={id:`receipt-${i}-${j}`,type:"observation",goalId:goal.id,
        generation:goal.generation,at:NOW-1};
      events.push(e);
      if(r.missing)continue;
      attestations.push({observationId:e.id,goalId:e.goalId,generation:e.generation,
        rootId:"root-"+i,receiptAt:e.at,originAt:r.originAt??NOW-100,claimId:goal.claimId,
        stance:r.aliasConflict&&j===1?opposite(r.sign):r.sign,
        dependencyGroup:r.aliasGroupConflict&&j===1?"unrelated":r.group,...r.override});
    }
  }
  if(reverse){events.reverse();attestations.reverse();}
  let cp=newCheckpoint(STREAM);
  for(const [i,event] of events.entries())
    cp=advanceReplaySafe(cp,{stream:STREAM,seq:i+1,event},goals,NOW).checkpoint;
  cp=advanceReplaySafe(cp,{stream:STREAM,seq:events.length+1,event:{id:"tick",type:"tick",at:NOW}},goals,NOW).checkpoint;
  return {cognition:cp.cognition,attestations};
}
const candidate=(x,g=goals,now=NOW)=>assessDependencyAware(x.cognition,x.attestations,g,goal.id,now);
const baseline=(x,g=goals,now=NOW)=>assessContestedClaim(x.cognition,x.attestations,g,goal.id,now);
const root=(sign,group,extra={})=>({sign,group,...extra});
const good=group=>root("supports",group);
const bad=group=>root("opposes",group);

test("shared failure domain counts once even with many roots and aliases",()=>{
  const x=build(Array.from({length:7},()=>root("supports","one",{copies:3})));
  assert.equal(baseline(x).verdict,"supports");
  const n=candidate(x);
  assert.equal(n.admittedRoots,7);assert.equal(n.declaredGroups,1);
  assert.equal(n.supports,1);assert.equal(n.verdict,"abstain");
});
test("two distinct coherent groups can support either polarity",()=>{
  for(const sign of ["supports","opposes"]){
    const x=build([root(sign,"a"),root(sign,"b"),root(sign,"b",{copies:3})]);
    assert.equal(candidate(x).verdict,sign);
  }
});
test("inconsistent group evidence and conflicting signed aliases veto the group",()=>{
  for(const conflict of [bad("a"),root("supports","a",{copies:2,aliasConflict:true})]){
    const n=candidate(build([good("a"),conflict,good("b")]));
    assert.equal(n.ambiguousGroups,1);assert.equal(n.supports,1);assert.equal(n.verdict,"abstain");
  }
});
test("missing, invalid or conflicting membership on an admitted root prevents conclusion",()=>{
  for(const unknown of [good(undefined),good(""),good(" padded "),good("x".repeat(129)),
    root("supports","a",{copies:2,aliasGroupConflict:true})]){
    const n=candidate(build([good("a"),good("b"),unknown]));
    assert.equal(n.invalidMembership,1);assert.equal(n.verdict,"abstain");
    assert.equal(n.reason,"unknown-or-conflicting-dependency");
  }
});
test("stale or unverified roots cannot reenter; claim and permission checked",()=>{
  const x=build([good("a"),good("b"),root("supports","c",{originAt:NOW-TTL}),
    root("supports","d",{missing:true}),root("supports","e",{override:{claimId:"wrong"}})]);
  const n=candidate(x);
  assert.equal(n.supports,2);assert.equal(n.ambiguousGroups,1);
  assert.equal(n.verdict,"supports");
  for(const g of [[],[{...goal,authorized:false}],[{...goal,completed:true}],
    [{...goal,generation:"new"}],[{...goal,claimId:"new"}]])
    assert.equal(candidate(x,g).verdict,"abstain");
  assert.equal(candidate(x,goals,NOW+TTL).verdict,"abstain");
  assert.throws(()=>candidate(x,goals,NOW-1),/inputs/);
  assert.throws(()=>candidate(x,[{...goal,claimId:undefined}]),/claim/);
});
test("read-only deterministic assessment, exact duplicates harmless",()=>{
  const roots=[good("a"),good("b"),bad("b"),good("c")];
  const x=build(roots),before=JSON.stringify(x),n=candidate(x);
  assert.deepEqual(candidate(build(roots,true)),n);
  assert.deepEqual(candidate({...x,attestations:[...x.attestations,x.attestations[0]]}),n);
  assert.equal(JSON.stringify(x),before);
  assert.equal(n.requiresApproval,true);assert.equal(n.action,"none");
});
test("distinct labels do not protect against hidden shared failure",()=>{
  assert.equal(candidate(build([bad("a"),bad("b"),bad("c")])).verdict,"opposes");
  // Ground truth is deliberately supports. The shared error is not represented.
});

function rng(seed){let x=seed>>>0;return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/2**32;};}
const integer=(r,n)=>Math.floor(r()*n);
const metrics=()=>({trials:0,correct:0,incorrect:0,abstained:0});
function score(m,v,t){m.trials++;m[v==="abstain"?"abstained":v===t?"correct":"incorrect"]++;}
function summarize(m){
  const answered=m.correct+m.incorrect;
  return {...m,answered,coverage:+(answered/m.trials).toFixed(4),
    selectiveAccuracy:answered?+(m.correct/answered).toFixed(4):null};
}
// Frozen seeds and thresholds. No parameter fitting. Identical truth/evidence
// for both methods; only the candidate uses the explicitly declared dependence.
const regimes=[
  {name:"independent",seed:0x9f1232aa,independent:true},
  {name:"clustered",seed:0x6f1e2c88},
  {name:"dominant-wrong-cluster",seed:0x123b7f22,dominantWrong:true},
  {name:"incomplete-labels",seed:0xc8ec6621,missing:.12},
  {name:"erroneous-split-labels",seed:0x612242ab,split:.30},
  {name:"hidden-common-mode",seed:0x9b4021fd,commonWrong:.25}
];
test("3600 fixed-seed trials compare actual old gate with dependency-aware gate",()=>{
  const total={baseline:metrics(),candidate:metrics()},byRegime={};
  let correctWithheld=0,wrongPrevented=0,correctRecovered=0,wrongIntroduced=0;
  for(const reg of regimes){
    const rand=rng(reg.seed),b=metrics(),c=metrics();
    let cw=0,wp=0,cr=0,wi=0;
    for(let trial=0;trial<600;trial++){
      const truth=rand()<.5?"supports":"opposes",commonWrong=rand()<(reg.commonWrong??0);
      const n=2+integer(rand,5),roots=[];
      for(let g=0;g<n;g++){
        const sign=commonWrong||(reg.dominantWrong&&g===0)||rand()>=.80?opposite(truth):truth;
        const count=reg.independent?1:reg.dominantWrong&&g===0?8:1+integer(rand,4);
        for(let j=0;j<count;j++){
          const group=rand()<(reg.missing??0)?undefined:
            rand()<(reg.split??0)?`split-${g}-${j}`:"domain-"+g;
          roots.push(root(sign,group,{copies:1+integer(rand,2)}));
        }
      }
      const x=build(roots,trial%2===1),old=baseline(x),next=candidate(x);
      assert.equal(next.requiresApproval,true);assert.equal(next.action,"none");
      if(reg.independent)assert.equal(next.verdict,old.verdict);
      if(roots.some(r=>r.group===undefined))assert.equal(next.verdict,"abstain");
      score(b,old.verdict,truth);score(c,next.verdict,truth);
      score(total.baseline,old.verdict,truth);score(total.candidate,next.verdict,truth);
      if(old.verdict===truth&&next.verdict!==truth)cw++;
      if(old.verdict===opposite(truth)&&next.verdict!==opposite(truth))wp++;
      if(old.verdict!==truth&&next.verdict===truth)cr++;
      if(old.verdict!==opposite(truth)&&next.verdict===opposite(truth))wi++;
    }
    correctWithheld+=cw;wrongPrevented+=wp;correctRecovered+=cr;wrongIntroduced+=wi;
    byRegime[reg.name]={baseline:summarize(b),candidate:summarize(c),
      correctLost:cw,wrongPrevented:wp,correctRecovered:cr,wrongIntroduced:wi};
  }
  console.log("ALFRED_DEPENDENCY_AWARE "+JSON.stringify({overall:{
    baseline:summarize(total.baseline),candidate:summarize(total.candidate)},
    byRegime,correctLost:correctWithheld,wrongPrevented,correctRecovered,wrongIntroduced}));
  assert.equal(total.candidate.trials,3600);
  assert.equal(total.baseline.correct-total.candidate.correct,correctWithheld-correctRecovered);
  assert.equal(total.baseline.incorrect-total.candidate.incorrect,wrongPrevented-wrongIntroduced);
  // Designed stress regimes, not evidence for real-world domain accuracy.
  assert.ok(byRegime["dominant-wrong-cluster"].candidate.incorrect<
    byRegime["dominant-wrong-cluster"].baseline.incorrect);
});
