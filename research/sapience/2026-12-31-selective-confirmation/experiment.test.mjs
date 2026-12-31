import test from "node:test";
import assert from "node:assert/strict";
import { advanceReplaySafe,newCheckpoint } from "../2026-12-28-replay-checkpoint/candidate.mjs";
import { assessDependencyAware } from "../2026-12-30-dependency-aware/candidate.mjs";
import { assessWithConfirmation,CONFIRMATION_WINDOW_MS } from "./candidate.mjs";

const NOW=10_000_000, STREAM="synthetic-confirmation";
const goal={id:"g",claimId:"synthetic-reminder-state",generation:"g-v1",priority:.9,authorized:true};
const goals=[goal];
const opposite=s=>s==="supports"?"opposes":"supports";
function build(roots,reverse=false){
  const events=[],attestations=[];
  for(const [i,r] of roots.entries()){
    for(let j=0;j<(r.copies??1);j++){
      const e={id:`receipt-${i}-${j}`,type:"observation",goalId:goal.id,
        generation:goal.generation,at:NOW-30};
      events.push(e);
      if(r.missing)continue;
      attestations.push({observationId:e.id,goalId:e.goalId,generation:e.generation,
        rootId:"root-"+i,receiptAt:e.at,originAt:NOW-100,claimId:goal.claimId,
        stance:r.sign,dependencyGroup:r.group,...r.override});
    }
  }
  if(reverse){events.reverse();attestations.reverse();}
  let cp=newCheckpoint(STREAM);
  for(const [i,event] of events.entries())
    cp=advanceReplaySafe(cp,{stream:STREAM,seq:i+1,event},goals,NOW-20).checkpoint;
  cp=advanceReplaySafe(cp,{stream:STREAM,seq:events.length+1,
    event:{id:"tick",type:"tick",at:NOW-20}},goals,NOW-20).checkpoint;
  return {cognition:cp.cognition,attestations};
}
function authority(extra={}){
  return {authorized:true,readOnly:true,declaredSeparate:true,goalId:goal.id,claimId:goal.claimId,
    generation:goal.generation,sourceId:"reference-source",dependencyGroup:"reference-domain",
    challengeId:"challenge-1",issuedAt:NOW-10,...extra};
}
function reference(sign="supports",extra={}){
  return {goalId:goal.id,claimId:goal.claimId,generation:goal.generation,
    sourceId:"reference-source",dependencyGroup:"reference-domain",challengeId:"challenge-1",
    rootId:"reference-root",stance:sign,observedAt:NOW-5,receiptAt:NOW-2,...extra};
}
const sign=(s,g)=>({sign:s,group:g});
const pair=(s="supports")=>build([sign(s,"a"),sign(s,"b")]);
const base=(x,g=goals,now=NOW)=>assessDependencyAware(x.cognition,x.attestations,g,goal.id,now);
const candidate=(x,a=authority(),r=reference(),g=goals,now=NOW)=>
  assessWithConfirmation(x.cognition,x.attestations,g,goal.id,now,a,r);
function safe(result){
  assert.equal(result.requiresApproval,true);assert.equal(result.action,"none");
  assert.ok(["supports","opposes","abstain"].includes(result.verdict));
  if(result.verdict!=="abstain"){
    assert.equal(result.verdict,result.baselineVerdict);
    assert.equal(result.confirmationEligible,true);assert.equal(result.referenceValidated,true);
  }
}

test("matching fresh separate confirmation corroborates either polarity; disagreement abstains",()=>{
  for(const s of ["supports","opposes"]){
    const x=pair(s);
    const yes=candidate(x,authority(),reference(s));safe(yes);assert.equal(yes.verdict,s);
    const no=candidate(x,authority(),reference(opposite(s)));safe(no);
    assert.equal(no.verdict,"abstain");assert.equal(no.reason,"confirmation-disagrees");
  }
});
test("baseline abstention never becomes an answer from reference alone",()=>{
  for(const x of [build([]),build([sign("supports","a")]),
    build([sign("supports","a"),sign("opposes","b")]),
    build([sign("supports","a"),sign("supports","b"),sign("supports",undefined)])]){
    const n=candidate(x);safe(n);assert.equal(n.verdict,"abstain");
    assert.equal(n.confirmationEligible,false);assert.equal(n.referenceValidated,false);
  }
});
test("no permission, wrong scope, or no read-only permission prevents confirmation",()=>{
  const x=pair();
  for(const a of [null,authority({authorized:false}),authority({readOnly:false}),
    authority({declaredSeparate:false}),authority({goalId:"other"}),authority({claimId:"other"}),
    authority({generation:"old"}),authority({sourceId:""}),authority({dependencyGroup:""}),
    authority({challengeId:""}),authority({issuedAt:NOW-21}),
    authority({issuedAt:NOW+1}),authority({issuedAt:NOW-CONFIRMATION_WINDOW_MS})]){
    const n=candidate(x,a);safe(n);assert.equal(n.verdict,"abstain");
    assert.equal(n.reason,"no-current-confirmation-authority");
    assert.equal(n.confirmationEligible,false);
  }
});
test("known domain or root overlap is never independent confirmation",()=>{
  const x=pair();
  const group=candidate(x,authority({dependencyGroup:"a"}),reference("supports",{dependencyGroup:"a"}));
  assert.equal(group.reason,"reference-domain-overlap");assert.equal(group.verdict,"abstain");
  const root=candidate(x,authority(),reference("supports",{rootId:"root-0"}));
  assert.equal(root.reason,"reference-root-overlap");assert.equal(root.verdict,"abstain");
  // Even an otherwise excluded record is conservatively checked for overlap.
  const y={...x,attestations:[...x.attestations,{dependencyGroup:"reference-domain"}]};
  assert.equal(candidate(y).verdict,"abstain");
});
test("reference must match authority, generation, live challenge and time, or abstain",()=>{
  const x=pair();
  const unavailable=candidate(x,authority(),null);safe(unavailable);
  assert.equal(unavailable.reason,"confirmation-unavailable");assert.equal(unavailable.confirmationEligible,true);
  for(const extra of [{goalId:"other"},{claimId:"other"},{generation:"old"},{sourceId:"unknown"},
    {dependencyGroup:"unapproved"},{challengeId:"previous"},{rootId:""},
    {stance:"unknown"},{observedAt:NOW-11},{receiptAt:NOW-6},{receiptAt:NOW+1},
    {observedAt:NOW+1},{observedAt:NOW-CONFIRMATION_WINDOW_MS}]){
    const n=candidate(x,authority(),reference("supports",extra));safe(n);
    assert.equal(n.verdict,"abstain");assert.equal(n.reason,"invalid-or-stale-confirmation");
  }
});
test("assessment rechecks revoked, completed, changed generation and expired primary evidence",()=>{
  const x=pair();
  for(const g of [[],[{...goal,authorized:false}],[{...goal,completed:true}],
    [{...goal,generation:"new"}],[{...goal,claimId:"new"}]]){
    const n=candidate(x,authority(),reference(),g);safe(n);assert.equal(n.verdict,"abstain");
  }
  assert.equal(candidate(x,authority(),reference(),goals,NOW+3_600_000).verdict,"abstain");
  assert.throws(()=>candidate(x,authority(),reference(),goals,NOW-21),/inputs/);
  // Fresh non-overlapping reference cannot resurrect expired confirmation authority.
  assert.equal(candidate(x,authority(),reference(),goals,NOW+CONFIRMATION_WINDOW_MS).verdict,"abstain");
});
test("pure deterministic check ignores exact duplicates, does not mutate or expose evidence",()=>{
  const x=pair(),a=authority(),r=reference(),prior=JSON.stringify({x,a,r});
  const one=candidate(x,a,r),two=candidate({...x,attestations:[...x.attestations,x.attestations[0]]},a,r);
  assert.deepEqual(one,two);assert.equal(JSON.stringify({x,a,r}),prior);
  assert.doesNotMatch(JSON.stringify(one),/synthetic-reminder-state|reference-root|reference-domain|challenge-1/);
  safe(one);
});
test("adversarial shared error still passes if supposed separate reference is jointly wrong",()=>{
  // Ground truth supports; all permitted-looking sources, including reference,
  // are jointly wrong. This is an explicit limit, not a passing accuracy claim.
  const n=candidate(pair("opposes"),authority(),reference("opposes"));
  assert.equal(n.verdict,"opposes");safe(n);
});

function rng(seed){let x=seed>>>0;return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/2**32;};}
const integer=(r,n)=>Math.floor(r()*n);
const metric=()=>({trials:0,correct:0,incorrect:0,abstained:0,checks:0,validated:0});
function score(m,verdict,truth,check=false,validated=false){
  m.trials++;m[verdict==="abstain"?"abstained":verdict===truth?"correct":"incorrect"]++;
  m.checks+=Number(check);m.validated+=Number(validated);
}
function summarize(m){
  const answered=m.correct+m.incorrect;
  return {...m,answered,coverage:+(answered/m.trials).toFixed(4),
    selectiveAccuracy:answered?+(m.correct/answered).toFixed(4):null};
}
// Fixed, predeclared seeds and policy, not fitted. Query cost is hypothetical:
// every candidate-eligible check would require one reference read; none is made.
const regimes=[
  {name:"independent-reference",seed:0x1034fc2b},
  {name:"hidden-primary-error-separate-reference",seed:0x5b387d20,common:.25},
  {name:"reference-scarce",seed:0xeaf24412,available:.35},
  {name:"reference-weak",seed:0x73321afd,referenceAccuracy:.55},
  {name:"known-overlap-or-mismatch",seed:0x1219e3cc,invalid:.35},
  {name:"joint-hidden-error",seed:0xfd203ac1,common:.25,shared:true}
];
test("3600 seeded trials compare actual prior gate, narrow-margin checks and all eligible checks",()=>{
  const total={baseline:metric(),narrow:metric(),candidate:metric()},byRegime={};
  for(const reg of regimes){
    const rand=rng(reg.seed),b=metric(),n=metric(),c=metric();
    for(let t=0;t<600;t++){
      const truth=rand()<.5?"supports":"opposes";
      const common=rand()<(reg.common??0);
      const groups=2+integer(rand,5),roots=[];
      for(let g=0;g<groups;g++){
        const s=!common&&rand()<.80?truth:opposite(truth);
        for(let j=0,count=1+integer(rand,4);j<count;j++)
          roots.push({sign:s,group:"domain-"+g,copies:1+integer(rand,2)});
      }
      const x=build(roots,t%2===1),old=base(x);
      const rs=(reg.shared&&common)||rand()>=(reg.referenceAccuracy??.95)?opposite(truth):truth;
      let a=authority({challengeId:"challenge-"+t}),
          r=reference(rs,{challengeId:"challenge-"+t});
      if(rand()>=(reg.available??.95))r=null;
      if(rand()<(reg.invalid??0)){
        if(rand()<.5){a={...a,dependencyGroup:"domain-0"};if(r)r={...r,dependencyGroup:"domain-0"};}
        else if(r)r={...r,generation:"wrong"};
      }
      const next=candidate(x,a,r);safe(next);
      // Ablation: only narrow 2-vote margins demand confirmation. A strong
      // consensus alone is not treated as authorization in the actual candidate.
      const narrowCheck=old.verdict!=="abstain"&&Math.abs(old.supports-old.opposes)===2;
      const narrowVerdict=narrowCheck?next.verdict:old.verdict;
      for(const [m,v,check,validated] of [
        [b,old.verdict,false,false],[n,narrowVerdict,narrowCheck&&next.confirmationEligible,narrowCheck&&next.referenceValidated],
        [c,next.verdict,next.confirmationEligible,next.referenceValidated],
        [total.baseline,old.verdict,false,false],
        [total.narrow,narrowVerdict,narrowCheck&&next.confirmationEligible,narrowCheck&&next.referenceValidated],
        [total.candidate,next.verdict,next.confirmationEligible,next.referenceValidated]
      ])score(m,v,truth,check,validated);
      if(next.verdict!=="abstain")assert.equal(next.verdict,old.verdict);
    }
    byRegime[reg.name]={baseline:summarize(b),narrow:summarize(n),candidate:summarize(c)};
    assert.ok(c.incorrect<=n.incorrect&&n.incorrect<=b.incorrect);
    assert.ok(c.correct<=n.correct&&n.correct<=b.correct);
  }
  const overall=Object.fromEntries(Object.entries(total).map(([k,v])=>[k,summarize(v)]));
  console.log("ALFRED_SELECTIVE_CONFIRMATION "+JSON.stringify({overall,byRegime,
    wrongPrevented:total.baseline.incorrect-total.candidate.incorrect,
    correctWithheld:total.baseline.correct-total.candidate.correct}));
  assert.equal(total.candidate.trials,3600);
  assert.ok(byRegime["hidden-primary-error-separate-reference"].candidate.incorrect<
    byRegime["hidden-primary-error-separate-reference"].baseline.incorrect);
  assert.ok(byRegime["joint-hidden-error"].candidate.incorrect>0);
});
