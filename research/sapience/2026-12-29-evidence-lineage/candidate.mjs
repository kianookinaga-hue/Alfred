// Research-only decision gate. Independent roots are asserted by a trusted
// provenance issuer, not inferred from text, device, receipt ID or repetition.
// No data collection, outcome updates, permission changes, I/O or actions.
import { evaluateInitiative } from "../../japan-cognitive-core.mjs";

const TTL=3_600_000, MAX_OBSERVATIONS=128, MAX_ATTESTATIONS=256, MAX_GOALS=128;
const label=x=>typeof x==="string"&&x.length>0&&x.length<=128&&x.trim()===x;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const fresh=(t,now)=>time(t)&&t<=now&&now-t<TTL;

function trustedRecord(raw){
  if(!raw||!label(raw.observationId)||!label(raw.goalId)||!label(raw.generation)||
    !label(raw.rootId)||!time(raw.receiptAt)||!time(raw.originAt)||raw.originAt>raw.receiptAt)
    return null;
  return {observationId:raw.observationId,goalId:raw.goalId,generation:raw.generation,
    rootId:raw.rootId,receiptAt:raw.receiptAt,originAt:raw.originAt};
}

/**
 * Read-only alternative assessment over the accepted observations of the
 * replay-safe checkpoint. Trusted, current origin attestations are separate
 * bounded input (not taken from a model response or untrusted client text).
 * All aliases of one root within a goal/grant contribute at most one vote.
 * Origin time, not a repeated receipt's time, governs evidence freshness.
 * Caller must never execute the baseline proposal when this gate abstains.
 */
export function assessIndependentEvidence(cognition,attestations,goals,now){
  if(!cognition||!time(now)||!time(cognition.assessedAt)||now<cognition.assessedAt||
      !Array.isArray(cognition.observations)||cognition.observations.length>MAX_OBSERVATIONS||
      !Array.isArray(attestations)||attestations.length>MAX_ATTESTATIONS||
      !Array.isArray(goals)||goals.length>MAX_GOALS)
    throw new TypeError("Invalid or oversized assessment inputs");
  const active=new Map(),ids=new Set();
  for(const g of goals){
    if(!g||!label(g.id)||ids.has(g.id))throw new TypeError("Ambiguous goal snapshot");
    ids.add(g.id);
    if(g.authorized===true&&!g.completed){
      if(!label(g.generation))throw new TypeError("Missing active generation");
      if(cognition.goalGenerations&&Object.hasOwn(cognition.goalGenerations,g.id)&&
          cognition.goalGenerations[g.id]===g.generation)active.set(g.id,g);
    }
  }

  // An invalid or conflicting record for the same observation invalidates
  // that observation. Identical repeats are harmless; never last-write-wins.
  const claims=new Map();
  for(const raw of attestations){
    if(!label(raw?.observationId))continue;
    const record=trustedRecord(raw),id=raw.observationId;
    if(!claims.has(id))claims.set(id,record);
    else if(JSON.stringify(claims.get(id))!==JSON.stringify(record))claims.set(id,null);
  }

  const groups=new Map(), seen=new Set();
  const excluded={inactiveOrStale:0,unverified:0,staleRoots:0,conflictingRoots:0,correlatedAliases:0};
  for(const o of cognition.observations){
    if(!o||!label(o.id)||seen.has(o.id))throw new TypeError("Invalid or ambiguous observation identity");
    seen.add(o.id);
    const goal=active.get(o.goalId);
    if(!goal||!fresh(o.at,now)){excluded.inactiveOrStale++;continue;}
    const r=claims.get(o.id);
    if(!r||r.goalId!==o.goalId||r.generation!==goal.generation||r.receiptAt!==o.at){
      excluded.unverified++;continue;
    }
    if(!groups.has(o.goalId))groups.set(o.goalId,new Map());
    const roots=groups.get(o.goalId);
    if(!roots.has(r.rootId))roots.set(r.rootId,{originAt:r.originAt,receipts:[],conflict:false});
    const group=roots.get(r.rootId);
    // Even a fresh receipt must not make an older acquisition look new.
    if(group.originAt!==r.originAt)group.conflict=true;
    group.receipts.push({id:o.id,at:o.at});
  }
  const independent=[];
  const support=[];
  for(const [goalId,roots] of groups){
    let independentRoots=0;
    for(const group of roots.values()){
      if(group.conflict){excluded.conflictingRoots++;continue;}
      if(!fresh(group.originAt,now)){excluded.staleRoots++;continue;}
      // Deterministic representative; result never depends on arrival order.
      group.receipts.sort((a,b)=>a.at-b.at||(a.id<b.id?-1:a.id>b.id?1:0));
      independent.push({id:group.receipts[0].id,goalId,at:group.originAt});
      excluded.correlatedAliases+=group.receipts.length-1;
      independentRoots++;
    }
    support.push({goalId,independentRoots});
  }
  independent.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  support.sort((a,b)=>a.goalId<b.goalId?-1:a.goalId>b.goalId?1:0);
  // Preserve the actual existing priority formula, threshold, cooldown and
  // requiresApproval flag; only the count and freshness of evidence change.
  const assessment=evaluateInitiative({observations:independent,goals:[...active.values()],
    now,lastAction:cognition.lastAction||0});
  return {assessment,support,excluded};
}
