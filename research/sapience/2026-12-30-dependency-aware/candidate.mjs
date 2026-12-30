// Research-only. Trusted dependency labels are input, not inferred from agreement.
// This assessment never executes an action or grants a permission.
import { assessIndependentEvidence } from "../2026-12-29-evidence-lineage/candidate.mjs";
import { MIN_MARGIN } from "../2026-12-30-contested-claim/candidate.mjs";

const TTL=3_600_000;
const label=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const fresh=(t,now)=>time(t)&&t<=now&&now-t<TTL;
const bound=(r,o,g)=>r&&r.observationId===o.id&&r.goalId===g.id&&
  r.generation===g.generation&&r.receiptAt===o.at&&label(r.rootId)&&
  time(r.originAt)&&r.originAt<=o.at;

/**
 * Collapse verified, signed roots sharing one declared failure domain.
 * Every alias must carry a consistent domain label. Unknown/conflicting
 * membership on any admitted root prevents a conclusion. Contradictory
 * signed roots veto their group rather than allowing selective counting.
 *
 * Labels are assumed to be supplied by the same trusted provenance issuer;
 * this does not authenticate them, infer hidden dependencies, or establish
 * that distinct domains are statistically independent.
 */
export function assessDependencyAware(cognition,attestations,goals,goalId,now){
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
  for(const id of representatives){
    const o=observations.get(id);
    const r=attestations.find(r=>o&&bound(r,o,goal));
    if(!r)throw new Error("Lineage representative invariant");
    roots.set(r.rootId,{originAt:r.originAt,stances:new Set(),groups:new Set(),
      ambiguous:false,unknownGroup:false});
  }
  for(const r of attestations){
    const o=observations.get(r?.observationId);
    if(!available||!o||!bound(r,o,goal)||!roots.has(r.rootId))continue;
    const root=roots.get(r.rootId);
    if(!label(r.dependencyGroup))root.unknownGroup=true;
    else root.groups.add(r.dependencyGroup);
    if(r.originAt!==root.originAt||r.claimId!==goal.claimId||
      !["supports","opposes"].includes(r.stance))root.ambiguous=true;
    else root.stances.add(r.stance);
  }
  const groups=new Map();
  let invalidMembership=0,ambiguousRoots=0;
  for(const root of roots.values()){
    const ambiguous=root.ambiguous||root.stances.size!==1;
    if(ambiguous)ambiguousRoots++;
    if(root.unknownGroup||root.groups.size!==1){invalidMembership++;continue;}
    const groupId=root.groups.values().next().value;
    if(!groups.has(groupId))groups.set(groupId,{stances:new Set(),ambiguous:false});
    const group=groups.get(groupId);
    if(ambiguous)group.ambiguous=true;
    else group.stances.add(root.stances.values().next().value);
  }
  let supports=0,opposes=0,ambiguousGroups=0;
  for(const group of groups.values()){
    if(group.ambiguous||group.stances.size!==1){ambiguousGroups++;continue;}
    if(group.stances.has("supports"))supports++;
    else opposes++;
  }
  const margin=supports-opposes;
  const verdict=available&&invalidMembership===0&&Math.abs(margin)>=MIN_MARGIN
    ?(margin>0?"supports":"opposes"):"abstain";
  const reason=!available?"inactive-or-unbound":
    invalidMembership?"unknown-or-conflicting-dependency":
    supports+opposes===0?"no-unambiguous-domain":
    verdict==="abstain"?"insufficient-domain-margin":"fixed-domain-margin-met";
  return {verdict,reason,supports,opposes,ambiguousRoots,ambiguousGroups,invalidMembership,
    admittedRoots:roots.size,declaredGroups:groups.size,baseLineageExclusions:lineage.excluded,
    requiresApproval:true,action:"none"};
}
