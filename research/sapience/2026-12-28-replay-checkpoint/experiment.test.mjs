import test from "node:test";
import assert from "node:assert/strict";
import { advanceGenerationAware } from "../2026-12-27-authorization-generation/candidate.mjs";
import { advanceReplaySafe,newCheckpoint,WINDOW } from "./candidate.mjs";

const START=10_000_000,NOW=START+10_000;
const STREAM="synthetic-source";
const goal={id:"g",generation:"g1",authorized:true,priority:1};
const goals=[goal];
const outcome=(seq,flat=false,overrides={})=>({
  stream:STREAM,seq,event:{id:"outcome-"+seq,type:"outcome",goalId:"g",generation:"g1",
    at:START+(flat?0:seq),status:seq%2?"success":"failure",...overrides}
});
const counts=s=>s.predictions?.g??{success:1,failure:1};
const oracle=n=>({success:1+Math.ceil(n/2),failure:1+Math.floor(n/2)});
const restore=s=>JSON.parse(JSON.stringify(s));
const ascending=n=>Array.from({length:n},(_,i)=>i+1);

function measure(m,actual,expected,exceptions) {
  m.traces++;
  if(actual.success===expected.success&&actual.failure===expected.failure)m.exactCounters++;
  if(actual.success>expected.success||actual.failure>expected.failure)m.tracesOvercounting++;
  if(actual.success<expected.success||actual.failure<expected.failure)m.tracesUndercounting++;
  m.excessOutcomeUpdates+=Math.max(0,actual.success-expected.success)+Math.max(0,actual.failure-expected.failure);
  m.missingOutcomeUpdates+=Math.max(0,expected.success-actual.success)+Math.max(0,expected.failure-actual.failure);
  m.exceptions+=exceptions;
}
const metrics=()=>({traces:0,exactCounters:0,tracesOvercounting:0,tracesUndercounting:0,
  excessOutcomeUpdates:0,missingOutcomeUpdates:0,exceptions:0});

function run(trace) {
  let old={},next=newCheckpoint(STREAM),exceptions=0,applied=0,peakPending=0,gapTooLarge=0;
  for(let i=0;i<trace.order.length;i++){
    const e=outcome(trace.order[i],trace.flat);
    try{old=advanceGenerationAware(old,e.event,goals,NOW).state;}catch{exceptions++;}
    const r=advanceReplaySafe(next,e,goals,NOW);
    next=r.checkpoint;applied+=r.applied;
    if(r.status==="gap-too-large")gapTooLarge++;
    peakPending=Math.max(peakPending,next.pending.length);
    assert.ok(next.pending.length<WINDOW);
    assert.ok(next.cognition.seen.length<=256);
    assert.ok((next.cognition.reflection.history||[]).length<=128);
    if(trace.restart){old=restore(old);next=restore(next);}
  }
  return {old:counts(old),next:counts(next.cognition),exceptions,nextState:next,
    applied,peakPending,gapTooLarge};
}

test("62 paired traces: same-timestamp long replay, bounded reordering, oversized gap and retry",()=>{
  const traces=[];
  // Deliberately hold timestamps equal in this block to isolate the finite ID
  // cache from the baseline's separate out-of-order timestamp rejection.
  for(const n of [257,300,384,512])for(const replay of [1,n-256,n-255,n])
    for(const restart of [false,true])
      traces.push({name:"long-replay",n,order:[...ascending(n),replay,replay],flat:true,restart});
  // Reverse each block: all positions are <= the 16-sequence gap window.
  // Distinct event times make premature processing / dropping visible.
  for(const n of [16,32,47])for(const width of [1,2,5,16])for(const restart of [false,true]){
    const order=[];const seqs=ascending(n);
    for(let i=0;i<n;i+=width)order.push(...seqs.slice(i,i+width).reverse());
    traces.push({name:"reordered",n,order,flat:false,restart});
  }
  // The initial receipt is outside the window. Retry via the ordinary ordered
  // stream; all n distinct receipts must eventually count exactly once.
  for(const n of [17,20,32])for(const restart of [false,true])
    traces.push({name:"oversize-retry",n,order:[n,...ascending(n),n],flat:false,restart});

  const baseline=metrics(),candidate=metrics();
  const byType={};let peakPending=0,gapRejections=0;
  for(const t of traces){
    const r=run(t),expected=oracle(t.n);
    measure(baseline,r.old,expected,r.exceptions);
    measure(candidate,r.next,expected,0);
    if(!byType[t.name])byType[t.name]={baseline:metrics(),candidate:metrics()};
    measure(byType[t.name].baseline,r.old,expected,r.exceptions);
    measure(byType[t.name].candidate,r.next,expected,0);
    peakPending=Math.max(peakPending,r.peakPending);gapRejections+=r.gapTooLarge;
    assert.deepEqual(r.next,expected,t.name);
    assert.equal(r.nextState.watermark,t.n);
    assert.deepEqual(r.nextState.pending,[]);
    assert.equal(r.applied,t.n);
    assert.equal(r.gapTooLarge,t.name==="oversize-retry"?1:0);
  }
  console.log("ALFRED_REPLAY_CHECKPOINT "+JSON.stringify({baseline,candidate,byType,peakPending,gapRejections}));
  assert.equal(traces.length,62);
  assert.equal(candidate.exactCounters,62);
  assert.equal(candidate.excessOutcomeUpdates,0);
  assert.equal(candidate.missingOutcomeUpdates,0);
  assert.ok(baseline.excessOutcomeUpdates>0);
  assert.ok(baseline.missingOutcomeUpdates>0);
  assert.equal(peakPending,WINDOW-1);
  assert.equal(gapRejections,6);
});

test("unresolved gap does not learn from ahead-of-gap receipts",()=>{
  let cp=newCheckpoint(STREAM);
  const far=advanceReplaySafe(cp,outcome(WINDOW+1),goals,NOW);
  assert.equal(far.status,"gap-too-large");assert.equal(far.checkpoint.watermark,0);
  assert.deepEqual(far.checkpoint.pending,[]);
  const later=advanceReplaySafe(far.checkpoint,outcome(2),goals,NOW);
  assert.equal(later.status,"buffered");
  assert.deepEqual(counts(later.checkpoint.cognition),{success:1,failure:1});
  assert.equal(later.checkpoint.cognition.assessment.selected,null);
  const dup=advanceReplaySafe(restore(later.checkpoint),outcome(2),goals,NOW);
  assert.equal(dup.status,"already-buffered");assert.equal(dup.applied,0);
  assert.equal(dup.checkpoint.pending.length,1);
  const flushed=advanceReplaySafe(dup.checkpoint,outcome(1),goals,NOW);
  assert.equal(flushed.applied,2);assert.equal(flushed.checkpoint.watermark,2);
  assert.deepEqual(counts(flushed.checkpoint.cognition),oracle(2));
});

test("checkpoint simulated crash before and after commit keeps exactly one update",()=>{
  const before=newCheckpoint(STREAM);
  const prepared=advanceReplaySafe(before,outcome(1),goals,NOW);
  // A pure transition can be discarded before an atomic commit.
  const retried=advanceReplaySafe(restore(before),outcome(1),goals,NOW);
  assert.deepEqual(prepared.checkpoint,retried.checkpoint);
  // A retry after a commit starts from the complete persisted checkpoint.
  const after=advanceReplaySafe(restore(retried.checkpoint),outcome(1),goals,NOW);
  assert.equal(after.status,"already-consumed");assert.equal(after.applied,0);
  assert.deepEqual(after.checkpoint,retried.checkpoint);
  assert.deepEqual(counts(after.checkpoint.cognition),oracle(1));
});

test("revoked buffered evidence is tombstoned and cannot seed a new grant",()=>{
  const pending=advanceReplaySafe(newCheckpoint(STREAM),outcome(2),goals,NOW).checkpoint;
  assert.equal(pending.pending[0].event.generation,"g1");
  const regranted=[{...goal,generation:"g2"}];
  const release=advanceReplaySafe(restore(pending),outcome(1),regranted,NOW+1);
  assert.equal(release.tombstoned,2);assert.equal(release.applied,0);
  assert.equal(release.checkpoint.watermark,2);
  assert.deepEqual(release.checkpoint.pending,[]);
  assert.deepEqual(release.checkpoint.cognition.predictions,{});
  assert.deepEqual(release.checkpoint.cognition.reflection,{});
  const fresh=advanceReplaySafe(release.checkpoint,outcome(3,false,{generation:"g2"}),regranted,NOW+2);
  assert.equal(fresh.applied,1);
  assert.deepEqual(counts(fresh.checkpoint.cognition),{success:2,failure:1});
  assert.deepEqual(fresh.checkpoint.cognition.goalGenerations,{g:"g2"});
});

test("revalidation on old receipt clears completed or revoked active evidence",()=>{
  let cp=newCheckpoint(STREAM);
  for(const seq of [1,2]){
    const e=outcome(seq);
    e.event.type="observation";delete e.event.status;
    cp=advanceReplaySafe(cp,e,goals,NOW).checkpoint;
  }
  assert.equal(cp.cognition.assessment.selected.goalId,"g");
  const stale=outcome(1);stale.event.type="observation";delete stale.event.status;
  const r=advanceReplaySafe(cp,stale,[],NOW+1);
  assert.equal(r.status,"already-consumed");
  assert.equal(r.checkpoint.cognition.assessment.selected,null);
  assert.deepEqual(r.checkpoint.cognition.observations,[]);
});

test("buffer is metadata-only; conflict, invalid envelope, and malformed checkpoint fail closed",()=>{
  const cp=newCheckpoint(STREAM);
  const e=outcome(2);e.event.transcript="synthetic-private-marker";
  const r=advanceReplaySafe(cp,e,goals,NOW);
  assert.ok(!JSON.stringify(r.checkpoint).includes("synthetic-private-marker"));
  const expected=restore(r.checkpoint);
  assert.throws(()=>advanceReplaySafe(r.checkpoint,outcome(2,false,{status:"success"}),goals,NOW),/Conflicting/);
  assert.deepEqual(r.checkpoint,expected);
  assert.throws(()=>advanceReplaySafe(cp,{...outcome(1),stream:"other-source"},goals,NOW),/stream/);
  assert.throws(()=>advanceReplaySafe(cp,{...outcome(1),seq:0},goals,NOW),/sequence/);
  assert.throws(()=>advanceReplaySafe(cp,outcome(1,false,{generation:undefined}),goals,NOW),/generation/);
  assert.throws(()=>advanceReplaySafe({...cp,version:9},outcome(1),goals,NOW),/checkpoint/);
  assert.throws(()=>advanceReplaySafe({...cp,pending:[{seq:1,event:null}]},outcome(1),goals,NOW),/gap/);
  assert.throws(()=>advanceReplaySafe(r.checkpoint,outcome(1),goals,NOW-1),/clock/);
  assert.throws(()=>advanceReplaySafe(cp,outcome(1),goals,START),/clock/);
});

test("corrupted source ordering cannot publish a partial transition",()=>{
  const pending=advanceReplaySafe(newCheckpoint(STREAM),outcome(2,false,{at:START+1}),goals,NOW).checkpoint;
  const before=restore(pending);
  assert.throws(()=>advanceReplaySafe(pending,outcome(1,false,{at:START+2}),goals,NOW),/Out-of-order/);
  assert.deepEqual(pending,before);
});
