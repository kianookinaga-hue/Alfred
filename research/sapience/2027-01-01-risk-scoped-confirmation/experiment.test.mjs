import test from "node:test";
import assert from "node:assert/strict";
import { advanceReplaySafe,newCheckpoint } from "../2026-12-28-replay-checkpoint/candidate.mjs";
import { assessDependencyAware } from "../2026-12-30-dependency-aware/candidate.mjs";
import { assessWithConfirmation } from "../2026-12-31-selective-confirmation/candidate.mjs";
import { assessRiskScoped,newConfirmationCheckpoint } from "./candidate.mjs";

const NOW=10_000_000,STREAM="synthetic-risk";
const goal={id:"g",claimId:"synthetic-claim",generation:"g-v1",priority:.9,authorized:true},goals=[goal];
const flip=s=>s==="supports"?"opposes":"supports";
function build(roots,reverse=false){
  const events=[],attestations=[];
  for(const [i,r] of roots.entries()){
    for(let j=0;j<(r.copies??1);j++){
      const e={id:`receipt-${i}-${j}`,type:"observation",goalId:goal.id,generation:goal.generation,at:NOW-30};
      events.push(e);
      attestations.push({observationId:e.id,goalId:e.goalId,generation:e.generation,rootId:"root-"+i,
        receiptAt:e.at,originAt:NOW-100,claimId:goal.claimId,stance:r.sign,dependencyGroup:r.group});
    }
  }
  if(reverse){events.reverse();attestations.reverse();}
  let cp=newCheckpoint(STREAM);
  for(const [i,event] of events.entries())cp=advanceReplaySafe(cp,{stream:STREAM,seq:i+1,event},goals,NOW-20).checkpoint;
  cp=advanceReplaySafe(cp,{stream:STREAM,seq:events.length+1,event:{id:"tick",type:"tick",at:NOW-20}},goals,NOW-20).checkpoint;
  return {cognition:cp.cognition,attestations};
}
const sign=(s,g)=>({sign:s,group:g}),pair=(s="supports")=>build([sign(s,"a"),sign(s,"b")]);
const sessionId="reference-session";
const newCP=()=>newConfirmationCheckpoint(sessionId);
const catalog=(risk="consequential",extra={})=>[{goalId:goal.id,claimId:goal.claimId,
  generation:goal.generation,risk,authorized:true,readOnly:true,referenceAllowed:true,declaredSeparate:true,
  sourceId:"reference-source",dependencyGroup:"reference-domain",...extra}];
function auth(n=1,extra={}){
  return {authorized:true,readOnly:true,declaredSeparate:true,goalId:goal.id,claimId:goal.claimId,
    generation:goal.generation,sourceId:"reference-source",dependencyGroup:"reference-domain",
    sessionId,challengeSeq:n,challengeId:sessionId+":"+n,issuedAt:NOW-10,...extra};
}
function ref(s="supports",n=1,extra={}){
  return {goalId:goal.id,claimId:goal.claimId,generation:goal.generation,
    sourceId:"reference-source",dependencyGroup:"reference-domain",sessionId,
    challengeSeq:n,challengeId:sessionId+":"+n,rootId:"reference-root-"+n,stance:s,
    observedAt:NOW-5,receiptAt:NOW-2,...extra};
}
const direct=(x,g=goals)=>assessDependencyAware(x.cognition,x.attestations,g,goal.id,NOW);
const always=(x,a,r,g=goals)=>assessWithConfirmation(x.cognition,x.attestations,g,goal.id,NOW,a,r);
const run=(x,c=catalog(),cp=newCP(),a=auth(),r=ref(),g=goals,now=NOW)=>
  assessRiskScoped(x.cognition,x.attestations,g,goal.id,now,c,cp,a,r);
function safe(n){
  assert.equal(n.action,"none");assert.equal(n.requiresApproval,true);
  if(n.disposition==="manual-review")assert.equal(n.verdict,"abstain");
  if(n.disposition==="corroborated-information"){assert.equal(n.referenceValidated,true);assert.equal(n.risk,"consequential");}
  if(n.disposition==="provisional-information"){assert.equal(n.risk,"informational");assert.equal(n.referenceValidated,false);assert.equal(n.confirmationEligible,false);}
}
test("informational-only catalog permits provisional answer without reference or consumption",()=>{
  const cp=newCP(),x=pair(),n=run(x,catalog("informational"),cp,null,null);safe(n);
  assert.equal(n.verdict,"supports");assert.equal(n.disposition,"provisional-information");
  assert.deepEqual(n.checkpoint,cp);
});
test("unknown, duplicated, malformed, or revoked catalog is manual review, never a low-risk default",()=>{
  const x=pair();
  for(const c of [null,[],[...catalog(),...catalog("informational")],catalog("unknown"),
    catalog("informational",{authorized:false}),catalog("informational",{generation:"wrong"}),
    catalog("informational",{readOnly:false}),catalog("informational",{claimId:"wrong"}),
    Array(129).fill(catalog()[0])]){
    const n=run(x,c);safe(n);assert.equal(n.verdict,"abstain");
    assert.equal(n.reason,"catalog-unavailable-or-ambiguous");
  }
});
test("consequential reply requires source bound by catalog and current read-only authority",()=>{
  const x=pair();
  for(const c of [catalog("consequential",{referenceAllowed:false}),catalog("consequential",{declaredSeparate:false}),
    catalog("consequential",{sourceId:"other"}),catalog("consequential",{dependencyGroup:"wrong"})]){
    const n=run(x,c);safe(n);assert.equal(n.verdict,"abstain");assert.equal(n.confirmationEligible,false);
  }
  for(const a of [null,auth(1,{authorized:false}),auth(1,{readOnly:false}),auth(1,{declaredSeparate:false})]){
    const n=run(x,catalog(),newCP(),a);safe(n);assert.equal(n.verdict,"abstain");
  }
  const n=run(x);safe(n);assert.equal(n.verdict,"supports");assert.equal(n.checkpoint.watermark,1);
});
test("validated agreement and disagreement both consume the ordinal; replay and gaps fail",()=>{
  const x=pair(),cp=newCP();
  for(const s of ["supports","opposes"]){
    const first=run(x,catalog(),cp,auth(),ref(s));safe(first);
    assert.equal(first.checkpoint.watermark,1);assert.equal(first.verdict,s==="supports"?s:"abstain");
    assert.equal(run(x,catalog(),first.checkpoint,auth(),ref(s)).reason,"stale-replayed-or-gapped-challenge");
    assert.equal(run(x,catalog(),first.checkpoint,auth(3),ref(s,3)).reason,"stale-replayed-or-gapped-challenge");
    assert.equal(run(x,catalog(),first.checkpoint,auth(2),ref("supports",2)).checkpoint.watermark,2);
    // A later convenient answer cannot replace a consumed contradiction.
    assert.equal(run(x,catalog(),first.checkpoint,auth(),ref()).verdict,"abstain");
  }
});
test("invalid or absent reference yields manual review without consuming; same ordinal can retry",()=>{
  const x=pair(),cp=newCP();
  for(const r of [null,ref("supports",1,{sessionId:"wrong"}),ref("supports",1,{challengeSeq:2}),
    ref("supports",1,{challengeId:"other"}),ref("supports",1,{sourceId:"other"}),
    ref("supports",1,{rootId:"root-0"}),ref("supports",1,{observedAt:NOW-11}),
    ref("supports",1,{receiptAt:NOW+1})]){
    const n=run(x,catalog(),cp,auth(),r);safe(n);assert.equal(n.verdict,"abstain");
    assert.equal(n.checkpoint.watermark,0);assert.equal(n.referenceValidated,false);
  }
  assert.equal(run(x,catalog(),cp,auth(),ref()).checkpoint.watermark,1);
  assert.equal(run(x,catalog(),cp,auth(1,{sessionId:"wrong"}),ref()).verdict,"abstain");
});
test("known dependent source cannot count as confirmation even under an approved label",()=>{
  const x=pair(),c=catalog("consequential",{dependencyGroup:"a"});
  const n=run(x,c,newCP(),auth(1,{dependencyGroup:"a"}),ref("supports",1,{dependencyGroup:"a"}));
  safe(n);assert.equal(n.reason,"reference-domain-overlap");assert.equal(n.checkpoint.watermark,0);
});
test("revoked or expired evidence, changed goal, and malformed checkpoint fail closed",()=>{
  const x=pair();
  for(const g of [[],[{...goal,authorized:false}],[{...goal,completed:true}],[{...goal,generation:"next"}]])
    assert.equal(run(x,catalog("informational"),newCP(),null,null,g).verdict,"abstain");
  assert.equal(run(x,catalog(),newCP(),auth(),ref(),goals,NOW+3_600_000).verdict,"abstain");
  assert.throws(()=>run(x,catalog(),null),/checkpoint/);
  assert.throws(()=>run(x,catalog(),{version:1,sessionId,watermark:-1}),/checkpoint/);
  const last={version:1,sessionId,watermark:Number.MAX_SAFE_INTEGER};
  assert.equal(run(x,catalog(),last).reason,"confirmation-stream-exhausted");
  assert.equal(run(build([]),catalog(),newCP(),auth(),ref()).verdict,"abstain");
});
test("pure checkpoint/result; explicit counterexample for mislabeled risk and jointly wrong source",()=>{
  const x=pair("opposes"),c=catalog("informational"),cp=newCP(),a=auth(),r=ref("opposes");
  const before=JSON.stringify({x,c,cp,a,r}),one=run(x,c,cp,a,r);
  // Latent truth supports; a mislabeled consequential claim will pass as provisional.
  assert.equal(one.verdict,"opposes");assert.equal(one.disposition,"provisional-information");
  // Even a correctly labeled consequential claim may be jointly wrong.
  assert.equal(run(x,catalog(),cp,a,r).verdict,"opposes");
  assert.deepEqual(run(x,c,cp,a,r),one);assert.equal(JSON.stringify({x,c,cp,a,r}),before);
  safe(one);
});
function rng(seed){let x=seed>>>0;return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/2**32;};}
const integer=(r,n)=>Math.floor(r()*n);
const metric=()=>({trials:0,correct:0,incorrect:0,abstained:0,checks:0});
const methods=["direct","always","scoped"], tiers=["informational","consequential"];
function counts(){return Object.fromEntries(methods.map(m=>[m,Object.fromEntries(tiers.map(t=>[t,metric()]))]));}
function score(m,v,truth,check){m.trials++;m[v==="abstain"?"abstained":v===truth?"correct":"incorrect"]++;m.checks+=Number(check);}
function sum(a,b){return Object.fromEntries(Object.keys(a).map(k=>[k,a[k]+b[k]]));}
function summary(m){let answered=m.correct+m.incorrect;return {...m,answered,coverage:+(answered/m.trials).toFixed(4),
  selectiveAccuracy:answered?+(m.correct/answered).toFixed(4):null};}
function summaries(o){return Object.fromEntries(methods.map(m=>[m,{...Object.fromEntries(tiers.map(t=>[t,summary(o[m][t])])),
  all:summary(sum(o[m].informational,o[m].consequential))}]));}
// Fixed seed distributions, no tuning. Ground truth and true tier never enter
// candidate except for the separately generated owner-catalog tier.
const regimes=[
  {name:"routine-separate",seed:0x829cce21},
  {name:"hidden-primary-error",seed:0x6c222efa,common:.25},
  {name:"scarce-reference",seed:0x8af10db2,available:.35},
  {name:"joint-hidden-error",seed:0x360eeef2,common:.25,shared:true},
  {name:"missing-catalog",seed:0x7c381ed1,missing:.20},
  {name:"misclassified-consequential",seed:0xce332a0f,common:.25,misclassified:.25}
];
test("3600 paired trials measure coverage, errors and hypothetical checking by true risk tier",()=>{
  const total=counts(),byRegime={};let misclassified=0,missing=0;
  for(const reg of regimes){
    const rand=rng(reg.seed),local=counts();
    for(let t=0;t<600;t++){
      const truth=rand()<.5?"supports":"opposes",risk=rand()<.4?"consequential":"informational";
      const common=rand()<(reg.common??0),groups=2+integer(rand,5),roots=[];
      for(let g=0;g<groups;g++){
        const s=!common&&rand()<.8?truth:flip(truth);
        for(let j=0,count=1+integer(rand,4);j<count;j++)roots.push({sign:s,group:"domain-"+g,copies:1+integer(rand,2)});
      }
      const x=build(roots,t%2===1),a=auth(),rs=reg.shared&&common||rand()>=.95?flip(truth):truth;
      const r=rand()<(reg.available??.95)?ref(rs):null;
      const mis=risk==="consequential"&&rand()<(reg.misclassified??0),absent=rand()<(reg.missing??0);
      const c=absent?[]:catalog(mis?"informational":risk);misclassified+=Number(mis);missing+=Number(absent);
      const b=direct(x),f=always(x,a,r),n=run(x,c,newCP(),a,r);safe(n);
      if(!absent&&!mis){assert.equal(n.verdict,risk==="informational"?b.verdict:f.verdict);}
      if(absent)assert.equal(n.verdict,"abstain");
      for(const [m,v,check] of [["direct",b.verdict,false],["always",f.verdict,f.confirmationEligible],
        ["scoped",n.verdict,n.confirmationEligible]]){
        score(local[m][risk],v,truth,check);score(total[m][risk],v,truth,check);
      }
    }
    byRegime[reg.name]=summaries(local);
    if(!reg.misclassified)assert.ok(local.scoped.consequential.incorrect<=local.always.consequential.incorrect);
    assert.ok(local.scoped.informational.checks===0);
  }
  const all=summaries(total);
  console.log("ALFRED_RISK_SCOPED "+JSON.stringify({overall:all,byRegime,misclassified,missing}));
  assert.equal(all.scoped.all.trials,3600);
  assert.ok(all.scoped.all.checks<all.always.all.checks);
  assert.ok(byRegime["misclassified-consequential"].scoped.consequential.incorrect>
    byRegime["misclassified-consequential"].always.consequential.incorrect);
});
