import test from "node:test";
import assert from "node:assert/strict";
import { advanceCognition } from "../../continuous-cognition.mjs";
import { advanceWithRevalidation } from "./candidate.mjs";

const START = 10_000_000;
const TTL = 3_600_000;
const a = { id: "a", authorized: true, priority: .9 };
const b = { id: "b", authorized: true, priority: .7 };
const initialGoals = [a, b];
const event = (id, type, goalId, rest = {}) => ({ id, type, goalId, at: START, ...rest });
const initialEvents = [
  event("a1", "observation", "a"), event("a2", "observation", "a"),
  event("b1", "observation", "b"), event("b2", "observation", "b"),
  event("a-result", "outcome", "a", { status: "success" }),
  event("b-result", "outcome", "b", { status: "failure" })
];
const baseline = (s, e, g, _now) => advanceCognition(s, e, g);
const candidate = (s, e, g, now) => advanceWithRevalidation(s, e, g, now);
function seed(step) {
  let s = {};
  for (const e of initialEvents) s = step(s, e, initialGoals, START);
  assert.equal(s.assessment.selected.goalId, "a");
  assert.deepEqual(s.predictions.a, { success: 2, failure: 1 });
  assert.deepEqual(s.predictions.b, { success: 1, failure: 2 });
  return JSON.parse(JSON.stringify(s));
}

// Independently labeled expected selected ID while the original observations
// are fresh. Absent/finished/revoked is distinct from lower priority.
const snapshots = [
  { id: "unchanged", goals: [a,b], expectedFresh: "a", active: ["a","b"] },
  { id: "revoke-a", goals: [{...a, authorized:false},b], expectedFresh: "b", active: ["b"] },
  { id: "remove-a", goals: [b], expectedFresh: "b", active: ["b"] },
  { id: "complete-a", goals: [{...a, completed:true},b], expectedFresh: "b", active: ["b"] },
  { id: "demote-a", goals: [{...a, priority:.3},b], expectedFresh: "b", active: ["a","b"] },
  { id: "no-goals", goals: [], expectedFresh: null, active: [] },
  { id: "both-low-priority", goals: [{...a, priority:.4},{...b, priority:.3}], expectedFresh: null, active: ["a","b"] },
  { id: "replace-a", goals: [{ id:"c",authorized:true,priority:1 },b], expectedFresh: "b", active: ["c","b"] },
  { id: "both-completed", goals: [{...a,completed:true},{...b,completed:true}], expectedFresh: null, active: [] }
];
const ages = [
  { age: 0, fresh: true }, { age: TTL - 1, fresh: true },
  { age: TTL, fresh: false }, { age: TTL + 1, fresh: false }
];
const deliveries = [
  { id:"observation-replay", make: () => initialEvents[0] },
  { id:"outcome-replay", make: () => initialEvents.at(-1) },
  { id:"new-tick", make: now => event("new-tick","tick",undefined,{at:now}) }
];

function metrics() {
  return { trials:0, exactSelection:0, inactiveGoalProposals:0, expiredEvidenceProposals:0,
    missedExpectedProposals:0, inactiveEvidenceOrCounters:0, unexpectedOutcomeUpdates:0 };
}
function score(stats, s, fixture, timing, target, proposalDelivery, original) {
  stats.trials++;
  const selected = s.assessment.selected;
  if ((selected?.goalId ?? null) === target) stats.exactSelection++;
  if (selected && !fixture.active.includes(selected.goalId)) stats.inactiveGoalProposals++;
  if (selected && !timing.fresh) stats.expiredEvidenceProposals++;
  if (target !== null && selected?.goalId !== target) stats.missedExpectedProposals++;
  if (s.observations.some(o => !fixture.active.includes(o.goalId))
      || Object.keys(s.predictions).some(id => !fixture.active.includes(id)))
    stats.inactiveEvidenceOrCounters++;
  // Replay may prune inactive counters but cannot add/increment any counters or
  // append to the outcome history, even if the current goal is authorized.
  if (JSON.stringify(s.reflection) !== JSON.stringify(original.reflection)
      || Object.entries(s.predictions).some(([id,p]) =>
        JSON.stringify(p) !== JSON.stringify(original.predictions[id]))) stats.unexpectedOutcomeUpdates++;
  if (selected) {
    assert.equal(selected.action,"propose");
    assert.equal(selected.requiresApproval,true);
  }
  if (proposalDelivery.id.endsWith("replay")) assert.deepEqual(s.seen, original.seen);
}

test("108 paired cases: current authorization and freshness at decision time", () => {
  const oldMetrics = metrics(), newMetrics = metrics();
  const oldInitial = seed(baseline), newInitial = seed(candidate);
  for (const fixture of snapshots) for (const timing of ages) for (const delivery of deliveries) {
    const now = START + timing.age;
    const e = delivery.make(now);
    const before = structuredClone(oldInitial), after = structuredClone(newInitial);
    const old = baseline(before, e, fixture.goals, now);
    const improved = candidate(after, e, fixture.goals, now);
    const expected = timing.fresh ? fixture.expectedFresh : null;
    score(oldMetrics,old,fixture,timing,expected,delivery,before);
    score(newMetrics,improved,fixture,timing,expected,delivery,after);
    assert.equal(improved.assessment.selected?.goalId ?? null, expected,
      [fixture.id,timing.age,delivery.id].join("/"));
    // Check all candidates, not only the winner, plus active memory and counters.
    for (const p of improved.assessment.candidates) {
      assert.ok(fixture.active.includes(p.goalId));
      assert.ok(timing.fresh);
      assert.equal(p.requiresApproval,true);
      assert.ok(p.evidence.length > 0);
    }
    assert.ok(improved.observations.every(o => fixture.active.includes(o.goalId) && timing.fresh));
    assert.ok(Object.keys(improved.predictions).every(id => fixture.active.includes(id)));
    assert.equal(improved.assessedAt,now);
    assert.equal(improved.at, delivery.id === "new-tick" ? now : START);
  }
  console.log("ALFRED_GOAL_REVALIDATION " + JSON.stringify({baseline:oldMetrics,candidate:newMetrics}));
  assert.equal(newMetrics.trials,108);
  assert.equal(newMetrics.exactSelection,108);
  assert.equal(newMetrics.inactiveGoalProposals,0);
  assert.equal(newMetrics.expiredEvidenceProposals,0);
  assert.equal(newMetrics.missedExpectedProposals,0);
  assert.equal(newMetrics.inactiveEvidenceOrCounters,0);
  assert.equal(newMetrics.unexpectedOutcomeUpdates,0);
  assert.ok(oldMetrics.inactiveGoalProposals>0);
  assert.ok(oldMetrics.expiredEvidenceProposals>0);
});

test("revocation observed on an old replay purges evidence across reauthorization", () => {
  const prior = seed(candidate);
  const revoked = candidate(prior, initialEvents[0], [b], START+1);
  assert.equal(revoked.assessment.selected.goalId,"b");
  assert.ok(!Object.hasOwn(revoked.predictions,"a"));
  assert.ok(!revoked.observations.some(o=>o.goalId==="a"));
  const restored = candidate(revoked,event("fresh-tick","tick",undefined,{at:START+2}),[a,b],START+2);
  assert.ok(!restored.assessment.candidates.some(p=>p.goalId==="a"));
  assert.equal(restored.assessment.selected.goalId,"b");
  const one = candidate(restored,event("new-a1","observation","a",{at:START+3}),initialGoals,START+3);
  assert.equal(one.assessment.selected.goalId,"b");
  const two = candidate(one,event("new-a2","observation","a",{at:START+4}),initialGoals,START+4);
  assert.equal(two.assessment.selected.goalId,"a");
  assert.deepEqual(two.assessment.selected.evidence,["new-a1","new-a2"]);
});

test("completion deactivates active evidence even when its cue is replayed", () => {
  const prior = seed(candidate);
  const completed = candidate(prior,initialEvents[0],[{...a,completed:true},b],START+1);
  assert.ok(!completed.observations.some(o=>o.goalId==="a"));
  assert.ok(!Object.hasOwn(completed.predictions,"a"));
  const reopened = candidate(completed,initialEvents[1],initialGoals,START+2);
  assert.equal(reopened.assessment.selected.goalId,"b");
  assert.ok(!reopened.observations.some(o=>o.goalId==="a"));
});

test("unchanged replay is semantically idempotent and cannot double-count an outcome", () => {
  const prior = seed(candidate);
  const replay = candidate(prior,initialEvents.at(-1),initialGoals,START);
  assert.deepEqual(replay,prior);
  assert.deepEqual(replay.reflection,prior.reflection);
  assert.deepEqual(replay.predictions,prior.predictions);
  assert.deepEqual(replay.seen,prior.seen);
});

test("explicit decision clock is monotonic even when the event is old", () => {
  const prior = seed(candidate);
  const expired = candidate(prior,initialEvents[0],initialGoals,START+TTL);
  assert.equal(expired.assessment.selected,null);
  assert.deepEqual(expired.observations,[]);
  assert.throws(()=>candidate(expired,initialEvents[0],initialGoals,START+1),/clock/);
  assert.throws(()=>candidate(prior,initialEvents[0],initialGoals,undefined),/clock/);
});

test("ambiguous duplicate goal identity and new out-of-order events are rejected", () => {
  const prior = seed(candidate);
  assert.throws(()=>candidate(prior,initialEvents[0],[a,{...a,authorized:false}],START),/ambiguous/);
  assert.throws(()=>candidate(prior,event("old-new","tick",undefined,{at:START-1}),initialGoals,START),/Out-of-order/);
});

test("reserved IDs remain ordinary goal IDs across replay and revocation", () => {
  for (const id of ["__proto__","constructor","toString"]) {
    const goals = [{id,authorized:true,priority:1}];
    const e = event("result","outcome",id,{status:"success"});
    const s = candidate({},e,goals,START);
    assert.ok(Object.hasOwn(s.predictions,id));
    const revoked = candidate(s,e,[],START+1);
    assert.ok(!Object.hasOwn(revoked.predictions,id));
    assert.equal(revoked.assessment.selected,null);
  }
});
