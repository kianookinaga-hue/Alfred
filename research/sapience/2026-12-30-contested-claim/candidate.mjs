// Research-only claim assessment, no execution or permission grants.
// Each goal generation identifies one fixed binary claim and the trusted issuer
// must bind polarity and provenance to it. No claim text or personal data.
import { assessIndependentEvidence } from "../2026-12-29-evidence-lineage/candidate.mjs";

export const MIN_MARGIN=2; // fixed in advance; nominal equal prior, 75% roots
const TTL=3_600_000;
const label=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const fresh=(t,now)=>time(t)&&t<=now&&now-t<TTL;
function bound(r,o,g){
  return r&&r.observationId===o.id&&r.goalId===g.id&&r.generation===g.generation
    &&r.receiptAt===o.at&&label(r.rootId)&&time(r.originAt)&&r.originAt<=o.at;
}

/**
 * Read-only, opt-in assessment over the verified representative receipts
 * selected by yesterday's lineage gate. Same root with conflicting/missing
 * polarity or mismatched claim is not corroboration for either side.
 *
 * Evidence root identifiers are not proof of statistical independence.
 * The 0.75 source accuracy and 0.5 prior are modeling assumptions only; no
 * probabilities are warranted for unmeasured real sources.
 */
export function assessContestedClaim(cognition,attestations,goals,goalId,now){
  if(!label(goalId))throw new TypeError("Invalid target goal");
  const lineage=assessIndependentEvidence(cognition,attestations,goals,now);
  const goal=goals.find(g=>g.id===goalId);
  const available=goal?.authorized===true&&!goal.completed&&
    cognition.goalGenerations&&Object.hasOwn(cognition.goalGenerations,goal.id)&&
    cognition.goalGenerations[goal.id]===goal.generation;
  if(available&&!label(goal.claimId))throw new TypeError("No bound claim identity");
  const representatives=available?
    (lineage.assessment.candidates.find(c=>c.goalId===goalId)?.evidence||[]):[];
  const observations=new Map(cognition.observations
    .filter(o=>o.goalId===goalId&&fresh(o.at,now)).map(o=>[o.id,o]));
  const roots=new Map();
  // The preceding gate already excludes invalid roots and ambiguous origin
  // metadata; the signed layer must not recreate a previously excluded root.
  for(const id of representatives){
    const o=observations.get(id);
    const r=attestations.find(r=>o&&bound(r,o,goal));
    if(!r)throw new Error("Lineage representative invariant");
    roots.set(r.rootId,{originAt:r.originAt,stances:new Set(),ambiguous:false});
  }
  // Inspect all matching aliases of each *admitted* root, not just the one
  // representative. A disagreement within a root is ambiguity, not two votes.
  // An alias invalidated by inconsistent provenance can conservatively veto
  // a root, but cannot contribute an extra root or increase its support.
  for(const r of attestations){
    const o=observations.get(r?.observationId);
    if(!available||!o||!bound(r,o,goal)||!roots.has(r.rootId))continue;
    const root=roots.get(r.rootId);
    if(r.originAt!==root.originAt||r.claimId!==goal.claimId||
      !["supports","opposes"].includes(r.stance))root.ambiguous=true;
    else root.stances.add(r.stance);
  }
  let supports=0,opposes=0,ambiguousRoots=0;
  for(const root of roots.values()){
    if(root.ambiguous||root.stances.size!==1){ambiguousRoots++;continue;}
    if(root.stances.has("supports"))supports++;
    else opposes++;
  }
  const margin=supports-opposes;
  const verdict=Math.abs(margin)>=MIN_MARGIN?(margin>0?"supports":"opposes"):"abstain";
  const reason=!available?"inactive-or-unbound":
    supports+opposes===0?"no-verified-signed-evidence":
    verdict==="abstain"?"insufficient-margin":"fixed-margin-met";
  // Nominal log-odds under the explicitly assumed model (not an empirical
  // confidence interval or guarantee). Log-odds avoids rounding to certainty.
  return {verdict,reason,supports,opposes,ambiguousRoots,
    nominalLogOdds:margin*Math.log(3),baseLineageExclusions:lineage.excluded,
    requiresApproval:true,action:"none"};
}

// Matched-information comparison: same signed roots, no uncertainty margin.
export function rootMajority({supports,opposes}){
  return supports===opposes?"abstain":supports>opposes?"supports":"opposes";
}
