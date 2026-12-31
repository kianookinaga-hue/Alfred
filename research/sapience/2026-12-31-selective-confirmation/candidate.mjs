// Research-only metacognitive control: an opt-in confirmation gate on a
// dependency-aware judgment. No external fetch, storage, execution or grant.
import { assessDependencyAware } from "../2026-12-30-dependency-aware/candidate.mjs";

export const CONFIRMATION_WINDOW_MS=60_000;
const label=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const stance=x=>x==="supports"||x==="opposes";
const fresh=(t,now)=>time(t)&&t<=now&&now-t<CONFIRMATION_WINDOW_MS;

/**
 * Contract: authority and reference are bounded trusted inputs, supplied by
 * an independent, permission-reviewed read-only integration (synthetic here).
 * Authority is current at assessment, scoped to one goal, claim, generation,
 * independently curated source/domain and unique short-lived challenge.
 * The reference source actually observed the defined claim after issuance.
 * Neither input is authenticated by this pure function. A distinct label
 * does not prove causal/statistical independence. No request is issued here.
 *
 * Every non-abstaining baseline judgment in this high-consequence policy
 * requires matching confirmation; a reference cannot create or flip one.
 * All outputs require human approval and never permit execution. A caller
 * must honor the abstention, must not fall back to the prior verdict.
 */
export function assessWithConfirmation(cognition,attestations,goals,goalId,now,authority,reference){
  // Re-evaluate authorization, freshness, contradictions and dependence at
  // decision time; never rely on a previously cached baseline judgment.
  const base=assessDependencyAware(cognition,attestations,goals,goalId,now);
  const out=(verdict,reason,confirmationEligible=false,referenceValidated=false)=>({
    verdict,reason,baselineVerdict:base.verdict,confirmationEligible,referenceValidated,
    requiresApproval:true,action:"none"
  });
  if(!stance(base.verdict))return out("abstain","baseline-abstained");
  const goal=goals.find(g=>g.id===goalId);
  if(!authority||authority.authorized!==true||authority.readOnly!==true||
    authority.declaredSeparate!==true||authority.goalId!==goalId||
    authority.generation!==goal.generation||authority.claimId!==goal.claimId||
    !label(authority.sourceId)||!label(authority.dependencyGroup)||!label(authority.challengeId)||
    !fresh(authority.issuedAt,now)||authority.issuedAt<cognition.assessedAt)
    return out("abstain","no-current-confirmation-authority");
  // Reject a known shared domain even if its receipt was excluded earlier.
  // Checking across all supplied attestations is intentionally conservative.
  if(attestations.some(r=>r?.dependencyGroup===authority.dependencyGroup))
    return out("abstain","reference-domain-overlap");
  if(reference==null)return out("abstain","confirmation-unavailable",true);
  if(reference.goalId!==goalId||reference.claimId!==goal.claimId||
    reference.generation!==goal.generation||reference.sourceId!==authority.sourceId||
    reference.dependencyGroup!==authority.dependencyGroup||
    reference.challengeId!==authority.challengeId||
    !label(reference.rootId)||!stance(reference.stance)||
    !fresh(reference.observedAt,now)||!fresh(reference.receiptAt,now)||
    reference.observedAt<authority.issuedAt||reference.receiptAt<reference.observedAt)
    return out("abstain","invalid-or-stale-confirmation",true);
  if(attestations.some(r=>r?.rootId===reference.rootId))
    return out("abstain","reference-root-overlap",true);
  if(reference.stance!==base.verdict)
    return out("abstain","confirmation-disagrees",true,true);
  return out(base.verdict,"confirmation-agrees",true,true);
}
