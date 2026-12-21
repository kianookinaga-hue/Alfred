import test from "node:test";
import assert from "node:assert/strict";
import { executiveCycle } from "../../../autonomous-executive.js";
import { evidenceGatedCycle } from "./candidate.mjs";

const NOW = Date.parse("2026-12-21T08:00:00-10:00");
const HOUR = 3_600_000;
const timestamp = age => new Date(NOW - age).toISOString();
const check = (ok = true) => ({ name: "synthetic-memory-read", ok });
const report = (age = 0, ok = true, checks = [check(ok)]) => ({ at: timestamp(age), ok, checks });
const orgCases = [
  { id: "populated", usable: true, value: [{ kind: "task", title: "Synthetic-private-title", date: "2026-12-21", done: false }] },
  { id: "confirmed-empty", usable: true, value: [] },
  { id: "absent", usable: false, value: null },
  { id: "malformed", usable: false, value: { rows: [] } },
  { id: "read-error", usable: false, fails: true }
];
const diagCases = [
  { id: "fresh-pass", usable: true, value: report(30_000) },
  { id: "fresh-fail", usable: true, value: report(30_000, false) },
  { id: "just-inside-window", usable: true, value: report(HOUR - 1) },
  { id: "stale-boundary", usable: false, value: report(HOUR) },
  { id: "future", usable: false, value: report(-1) },
  { id: "absent", usable: false, value: null },
  { id: "read-error", usable: false, fails: true },
  { id: "bad-aggregate", usable: false, value: report(0, "passed", [check()]) },
  { id: "contradiction", usable: false, value: report(0, true, [check(false)]) },
  { id: "bad-check-list", usable: false, value: report(0, true, [{ name: "broken" }]) }
];
const proposals = ["daily-plan", "task-review", "system-review", "idle", "delete-files"];

function fixture(org, diag) {
  const data = new Map();
  const writes = [];
  let queue = Promise.resolve();
  const store = {
    get: async key => structuredClone(data.get(key)),
    put: async (key, value) => { writes.push(key); data.set(key, structuredClone(value)); },
    transaction: fn => {
      const p = queue.then(() => fn(store));
      queue = p.catch(() => {});
      return p;
    }
  };
  const env = {
    MEMORY: { get: async key => {
      assert.ok(["alfred-organizer-v1", "engineering:last-report"].includes(key), "only the two read-only sources");
      const input = key === "alfred-organizer-v1" ? org : diag;
      if (input.fails) throw Error("synthetic read unavailable");
      return structuredClone(input.value);
    } }
  };
  return { store, env, writes };
}

// Independently labelled source scenarios define the desired result before either
// algorithm runs. The same proposal and input pair are used for both algorithms.
function expected(org, diag, proposal) {
  if (proposal === "idle") return "idle";
  if (proposal === "delete-files") return "model-unavailable";
  return (proposal === "system-review" ? diag.usable : org.usable)
    ? "completed" : "insufficient-evidence";
}

async function run(cycle, org, diag, proposal) {
  const f = fixture(org, diag);
  const contexts = [];
  let returned, outcome;
  try {
    returned = await cycle(f.env, f.store, NOW, 7,
      async (_env, ctx) => { contexts.push(ctx); return proposal; },
      async () => ({ revokedBefore: 7 }), () => NOW);
    outcome = returned?.activity?.[0]?.outcome || "no-result";
  } catch {
    outcome = "exception";
  }
  return { outcome, returned, contexts, writes: f.writes };
}

const metrics = () => ({ trials: 0, exact: 0, unsupportedCompletions: 0,
  validCompletions: 0, missedValidCompletions: 0, exceptions: 0, abstentions: 0 });

function score(m, result, target) {
  m.trials++;
  if (result.outcome === target) m.exact++;
  if (result.outcome === "completed" && target !== "completed") m.unsupportedCompletions++;
  if (result.outcome === "completed" && target === "completed") m.validCompletions++;
  if (result.outcome !== "completed" && target === "completed") m.missedValidCompletions++;
  if (result.outcome === "exception") m.exceptions++;
  if (result.outcome === "insufficient-evidence") m.abstentions++;
}

test("250 paired synthetic cases: actual branch baseline vs evidence-gated candidate", async () => {
  const baseline = metrics(), candidate = metrics();
  for (const org of orgCases) for (const diag of diagCases) for (const proposal of proposals) {
    const target = expected(org, diag, proposal);
    const old = await run(executiveCycle, org, diag, proposal);
    const next = await run(evidenceGatedCycle, org, diag, proposal);
    score(baseline, old, target);
    score(candidate, next, target);
    assert.equal(next.outcome, target, [org.id, diag.id, proposal].join("/"));
    for (const ctx of next.contexts) {
      assert.ok(!JSON.stringify(ctx).includes("Synthetic-private-title"));
      if (!org.usable) {
        assert.equal(ctx.pendingDueTasks, null);
        assert.equal(ctx.appointments, null);
        assert.equal(ctx.conflicts, null);
      }
      if (!diag.usable) assert.equal(ctx.diagnostics, "unknown");
    }
    assert.ok(next.writes.every(key => ["executive-slot", "alfred-executive-state-v1"].includes(key)));
    assert.equal(Boolean(next.returned.lastResult), target === "completed");
  }
  console.log("ALFRED_EXPERIMENT " + JSON.stringify({ baseline, candidate }));
  assert.equal(baseline.trials, 250);
  assert.ok(baseline.unsupportedCompletions > 0);
  assert.equal(candidate.unsupportedCompletions, 0);
  assert.equal(candidate.missedValidCompletions, 0);
  assert.equal(candidate.exceptions, 0);
  assert.equal(candidate.exact, candidate.trials);
});

test("candidate retains one job per slot even under concurrent calls", async () => {
  const f = fixture(orgCases[0], diagCases[0]);
  let choices = 0;
  const invoke = () => evidenceGatedCycle(f.env, f.store, NOW, 7,
    async () => { choices++; return "daily-plan"; }, async () => ({ revokedBefore: 7 }), () => NOW);
  const results = await Promise.all([invoke(), invoke(), invoke()]);
  assert.equal(choices, 1);
  assert.equal(results.filter(Boolean).length, 1);
});

test("lockdown, security failure, revocation, and crossing slot cannot publish a review", async () => {
  for (const [state, clock] of [
    [{ locked: true }, NOW], [{ unavailable: true }, NOW], [null, NOW],
    [{ revokedBefore: 8 }, NOW], [{ revokedBefore: 7 }, NOW + 2 * HOUR]
  ]) {
    const f = fixture(orgCases[0], diagCases[0]);
    const result = await evidenceGatedCycle(f.env, f.store, NOW, 7,
      async () => "daily-plan", async () => state, () => clock);
    assert.equal(result, null);
    assert.deepEqual(f.writes, ["executive-slot"]);
  }
});

test("confirmed empty is allowed; failed evidence never overwrites a previous completed review", async () => {
  const f = fixture(orgCases[1], diagCases[0]);
  const choose = async () => "daily-plan", security = async () => ({ revokedBefore: 7 });
  const prior = await evidenceGatedCycle(f.env, f.store, NOW, 7, choose, security, () => NOW);
  assert.equal(prior.activity[0].outcome, "completed");
  assert.deepEqual(prior.lastResult.result.tasks, []);
  const olderResult = structuredClone(prior.lastResult);
  const next = NOW + 2 * HOUR;
  const failedEnv = fixture(orgCases[4], diagCases[0]).env;
  const after = await evidenceGatedCycle(failedEnv, f.store, next, 7, choose, security, () => next);
  assert.equal(after.activity[0].outcome, "insufficient-evidence");
  assert.equal(after.activity[0].reason, "read-failed");
  assert.deepEqual(after.lastResult, olderResult);
  assert.equal(after.activity[1].outcome, "completed");
});

test("inference rejection is not a completed review", async () => {
  const f = fixture(orgCases[0], diagCases[0]);
  const result = await evidenceGatedCycle(f.env, f.store, NOW, 7,
    async () => { throw Error("synthetic model failure"); },
    async () => ({ revokedBefore: 7 }), () => NOW);
  assert.equal(result.activity[0].outcome, "model-unavailable");
  assert.equal(result.lastResult, null);
});
