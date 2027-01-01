// Research-only, read-only reasoning over synthetic data. No I/O or actions.
// The trusted caller supplies an owner-reviewed catalog, current authorization,
// and an atomically maintained confirmation checkpoint. Do not reset on error.
import { assessDependencyAware } from "../2026-12-30-dependency-aware/candidate.mjs";
import { assessWithConfirmation } from "../2026-12-31-selective-confirmation/candidate.mjs";
const label=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
const session=x=>label(x)&&x.length<=90;
const seq=x=>Number.isSafeInteger(x)&&x>=0;
const stance=x=>x==="supports"||x==="opposes";
const tier=x=>x==="informational"||x==="consequential";
const validEntry=x=>x&&label(x.goalId)&&label(x.claimId)&&label(x.generation)&&
  tier(x.risk)&&typeof x.authorized==="boolean"&&x.readOnly===true&&
  (x.risk==="informational"||(
    label(x.sourceId)&&label(x.dependencyGroup)&&
    typeof x.referenceAllowed==="boolean"&&typeof x.declaredSeparate==="boolean"));
export function newConfirmationCheckpoint(sessionId){
  if(!session(sessionId))throw new TypeError("Invalid confirmation stream");
  return {version:1,sessionId,watermark:0};
}
function validateCheckpoint(cp){
  if(!cp||cp.version!==1||!session(cp.sessionId)||!seq(cp.watermark))
    throw new TypeError("Invalid confirmation checkpoint; no implicit reset");
}
function catalogEntry(catalog,goal){
  if(!Array.isArray(catalog)||catalog.length>128||!catalog.every(validEntry))return null;
  // Exact identity/generation scope. Never infer risk from words or model output.
  const matches=catalog.filter(x=>x.goalId===goal.id&&x.claimId===goal.claimId&&x.generation===goal.generation);
  return matches.length===1&&matches[0].authorized===true?matches[0]:null;
}

/**
 * A direct informational verdict is provisional and never action authority.
 * An unknown catalog entry or consequential claim without a fully validated
 * reference goes to manual review (a status, not an action or actual prompt).
 * Only a structurally valid reference (agreement OR disagreement) consumes
 * the next ordinal. Missing/invalid references leave it pending; caller must
 * retry/reconcile rather than silently skip. Checkpoint and result must be
 * committed atomically before presentation; no implicit persistence here.
 * All external identities and authorization metadata are trusted assumptions.
 */
export function assessRiskScoped(cognition,attestations,goals,goalId,now,catalog,checkpoint,authority,reference){
  validateCheckpoint(checkpoint);
  const base=assessDependencyAware(cognition,attestations,goals,goalId,now);
  const current={version:1,sessionId:checkpoint.sessionId,watermark:checkpoint.watermark};
  const out=(verdict,disposition,reason,risk=null,confirmationEligible=false,referenceValidated=false,consumed=false)=>({
    verdict,disposition,reason,risk,confirmationEligible,referenceValidated,
    checkpoint:{...current,watermark:current.watermark+Number(consumed)},
    requiresApproval:true,action:"none"
  });
  const review=(reason,risk=null,eligible=false,validated=false,consumed=false)=>
    out("abstain","manual-review",reason,risk,eligible,validated,consumed);
  if(!stance(base.verdict))return review("baseline-abstained");
  const goal=goals.find(g=>g.id===goalId),entry=catalogEntry(catalog,goal);
  if(!entry)return review("catalog-unavailable-or-ambiguous");
  if(entry.risk==="informational")
    return out(base.verdict,"provisional-information","catalog-informational","informational");
  if(!entry.referenceAllowed||!entry.declaredSeparate||!authority||
     authority.sourceId!==entry.sourceId||authority.dependencyGroup!==entry.dependencyGroup||
     authority.readOnly!==true||authority.authorized!==true||authority.declaredSeparate!==true)
    return review("catalog-reference-unavailable","consequential");
  if(current.watermark===Number.MAX_SAFE_INTEGER)return review("confirmation-stream-exhausted","consequential");
  const next=current.watermark+1, challenge=current.sessionId+":"+next;
  if(authority.sessionId!==current.sessionId||authority.challengeSeq!==next||authority.challengeId!==challenge)
    return review("stale-replayed-or-gapped-challenge","consequential");
  // Ignore any reference that is not part of this exact challenge stream;
  // prior confirmation gate still validates authority, scope and time.
  const invalidStream=reference!=null&&(reference.sessionId!==current.sessionId||reference.challengeSeq!==next);
  const result=assessWithConfirmation(cognition,attestations,goals,goalId,now,authority,invalidStream?null:reference);
  if(!result.referenceValidated)
    return review(invalidStream&&result.confirmationEligible?"reference-stream-mismatch":result.reason,
      "consequential",result.confirmationEligible);
  // Consume even disagreement: a validated conflicting receipt must not be
  // retried until a convenient answer appears under the same challenge.
  if(result.verdict==="abstain")
    return review(result.reason,"consequential",true,true,true);
  return out(result.verdict,"corroborated-information",result.reason,"consequential",true,true,true);
}
