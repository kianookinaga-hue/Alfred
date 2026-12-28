// Research-only, one authenticated immutable receipt stream. No I/O or actions.
// A contiguous watermark survives eviction of the underlying 256-ID cache.
// Buffer at most 15 ahead-of-gap metadata records; never skip a missing sequence.
import { advanceGenerationAware } from "../2026-12-27-authorization-generation/candidate.mjs";

export const WINDOW = 16;
const label = x => typeof x === "string" && x.length > 0 && x.length <= 128 && x.trim() === x;
const positive = x => Number.isSafeInteger(x) && x > 0;
const time = x => Number.isSafeInteger(x) && x >= 0;

export function newCheckpoint(stream) {
  if (!label(stream)) throw new TypeError("Invalid stream identity");
  return {version:1,stream,watermark:0,pending:[],cognition:{}};
}

// Construct a bounded canonical record. Never retain transcript or extra fields.
function canonical(event) {
  if (!event || !label(event.id) || !time(event.at) ||
      !["tick","observation","outcome"].includes(event.type))
    throw new TypeError("Invalid receipt event");
  const e={id:event.id,type:event.type,at:event.at};
  if(e.type!=="tick"){
    if(!label(event.goalId)||!label(event.generation))
      throw new TypeError("Invalid goal/generation receipt");
    e.goalId=event.goalId;e.generation=event.generation;
  }
  if(e.type==="outcome"){
    if(!["success","failure","unknown"].includes(event.status))
      throw new TypeError("Invalid outcome");
    e.status=event.status;
  }
  return e;
}

function validateCheckpoint(cp) {
  if(!cp || cp.version!==1 || !label(cp.stream) || !time(cp.watermark) ||
      !Array.isArray(cp.pending) || cp.pending.length>=WINDOW ||
      !cp.cognition || typeof cp.cognition!=="object" || Array.isArray(cp.cognition))
    throw new TypeError("Invalid checkpoint; do not reset implicitly");
  const seen=new Set();
  for(const p of cp.pending){
    if(!p || !positive(p.seq) || p.seq-cp.watermark<=1 ||
        p.seq-cp.watermark>WINDOW || seen.has(p.seq))
      throw new TypeError("Invalid checkpoint gap");
    seen.add(p.seq);
    if(p.event!==null)canonical(p.event);
  }
}

// The prior controller's explicitly rejected no-goal path reconciles goals and
// expiry without writing an observation, a tick, an outcome or a seen ID.
function reconcile(cognition,goals,now) {
  const r=advanceGenerationAware(cognition,
    {id:"research-revalidation-only",type:"observation",at:now},goals,now);
  if(r.receiptStatus!=="rejected-generation")throw new Error("Revalidation invariant");
  return r.state;
}
const eligible=(event,active)=>event.type==="tick" ||
  (Object.hasOwn(active,event.goalId)&&active[event.goalId]===event.generation);

/**
 * The caller MUST supply an authenticated, nonreused source-stream identity,
 * immutable globally unique event IDs, contiguous positive sequence numbers,
 * nondecreasing event times by sequence, current authoritative goals, and a
 * trusted monotonic clock. All are synthetic in this experiment.
 *
 * Checkpoint and cognitive state must be committed atomically by the caller;
 * this pure function is not a real database or exactly-once delivery guarantee.
 * A seq beyond the bounded gap window requests retry, without accepting it.
 * Terminal rejected-generation positions are tombstoned without event metadata.
 */
export function advanceReplaySafe(cp, envelope, goals, now) {
  validateCheckpoint(cp);
  if(!envelope || envelope.stream!==cp.stream || !positive(envelope.seq))
    throw new TypeError("Invalid or mismatched receipt stream/sequence");
  const event=canonical(envelope.event), seq=envelope.seq;
  if(!time(now)||event.at>now)throw new RangeError("Invalid receipt clock");

  let cognition=reconcile(cp.cognition,goals,now);
  const active=cognition.goalGenerations;
  // A permission change can invalidate buffered receipts too; drop their metadata.
  const pending=new Map(cp.pending.map(p=>{
    const e=p.event===null?null:canonical(p.event);
    return [p.seq,e&&eligible(e,active)?e:null];
  }));
  let watermark=cp.watermark, status, applied=0, tombstoned=0;
  if(seq<=watermark)status="already-consumed";
  else if(seq-watermark>WINDOW)status="gap-too-large";
  else if(pending.has(seq)){
    const prior=pending.get(seq);
    if(prior!==null&&JSON.stringify(prior)!==JSON.stringify(event))
      throw new Error("Conflicting immutable buffered receipt");
    status="already-buffered";
  }else{
    pending.set(seq,eligible(event,active)?event:null);
    status="buffered";
  }

  // A missing receipt can release several buffered positions. Apply in source
  // order using original timestamps, never modification to decision time.
  while(watermark<Number.MAX_SAFE_INTEGER&&pending.has(watermark+1)){
    const e=pending.get(watermark+1);pending.delete(watermark+1);
    if(e===null)tombstoned++;
    else{
      const r=advanceGenerationAware(cognition,e,goals,now);
      cognition=r.state;
      if(r.receiptStatus==="accepted")applied++;
      else if(r.receiptStatus==="rejected-generation")tombstoned++;
    }
    watermark++;
  }
  if(status==="buffered"&&seq<=watermark)status="consumed";
  return {
    checkpoint:{version:1,stream:cp.stream,watermark,
      pending:[...pending.entries()].sort(([a],[b])=>a-b).map(([seq,event])=>({seq,event})),cognition},
    status,applied,tombstoned
  };
}
