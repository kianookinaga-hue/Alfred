import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { advanceRuntime, RUNTIME_KEY, runtimeContext } from "../persistent-runtime.js";

function makeMemoryStore(initial = null) {
  const map = new Map();
  if (initial !== null) map.set(RUNTIME_KEY, initial);
  return {
    map,
    async get(key) { return map.has(key) ? structuredClone(map.get(key)) : null; },
    async put(key, value) { map.set(key, structuredClone(value)); },
    async transaction(fn) {
      const tx = {
        async get(key) { return map.has(key) ? structuredClone(map.get(key)) : null; },
        async put(key, value) { map.set(key, structuredClone(value)); }
      };
      return fn(tx);
    }
  };
}

function makeEnv() {
  const kv = new Map();
  return {
    kv,
    MEMORY: {
      async get(key, type) {
        if (!kv.has(key)) return null;
        const value = kv.get(key);
        return type === "json" ? structuredClone(value) : JSON.stringify(value);
      },
      async put(key, value) {
        kv.set(key, typeof value === "string" ? JSON.parse(value) : structuredClone(value));
      }
    }
  };
}

test("persistent runtime integrates predictive state and chaotic readiness across events", async () => {
  const store = makeMemoryStore();
  const env = makeEnv();
  let now = 1_760_000_000_000;
  const first = await advanceRuntime(env, store, {
    kind: "turn",
    id: "turn:1",
    user: "How is speech recognition turn taking working?",
    assistant: "I am monitoring the adaptive timing module, sir."
  }, 0, {
    clock: () => now,
    security: async () => ({ revokedBefore: 0, locked: false }),
    research: async () => [],
    reflect: async () => ({ success: true, skipped: true })
  });
  assert.ok(first?.view?.selfModel);
  assert.equal(first.view.selfModel.steps, 1);
  assert.equal(first.view.selfModel.consciousnessClaim, false);
  assert.ok(first.view.readiness && first.view.readiness.listeningFocus > 0.5);
  now += 60_000;
  const second = await advanceRuntime(env, store, { kind: "observe", id: "obs:1" }, 0, {
    clock: () => now,
    security: async () => ({ revokedBefore: 0, locked: false }),
    research: async () => [],
    reflect: async () => ({ success: true, skipped: true })
  });
  assert.equal(second.view.selfModel.steps, 2);
  assert.notEqual(second.view.readiness.chaos, first.view.readiness.chaos);
  const saved = store.map.get(RUNTIME_KEY);
  assert.ok(saved.predictiveModel.episodicMemory.length >= 2);
  assert.ok(saved.chaos.x > 0 && saved.chaos.x < 1);
  for (const goal of saved.predictiveModel.proposedGoals) {
    assert.equal(goal.authorized, false);
    assert.equal(goal.requiresApproval, true);
  }
  assert.ok(runtimeContext(second.view, now).includes("consciousnessClaim"));
});

test("persistent runtime safely adds predictive state to legacy v1 records", async () => {
  const legacy = {
    version: 1,
    revision: 5,
    epoch: 0,
    lastProbe: 1_760_000_000_000,
    world: {},
    hashes: {},
    seen: ["old:1"],
    voice: { count: 2, initiativeCount: 0, recent: [], lastSession: 0, lastAt: 0, timings: [], announced: [] },
    work: {},
    interest: [],
    research: { reports: [], lastAttempt: 0, lease: null },
    reflection: { lastAttempt: 0, lease: null },
    ledger: []
  };
  const store = makeMemoryStore(legacy);
  const env = makeEnv();
  const result = await advanceRuntime(env, store, { kind: "observe", id: "mig:1" }, 0, {
    clock: () => 1_760_000_060_000,
    security: async () => ({ revokedBefore: 0, locked: false }),
    research: async () => [],
    reflect: async () => ({ success: true, skipped: true })
  });
  assert.equal(result.view.selfModel.steps, 1);
  assert.equal(result.view.voice.completed, 2);
});

test("voice capture adaptive controller classifies questions, fillers, and BRP cooldown", () => {
  const source = fs.readFileSync(new URL("../voice-capture.js", import.meta.url), "utf8");
  const context = vm.createContext({ Date, Math, Number, String, Boolean, RegExp, Object, Array });
  vm.runInContext(source, context);
  const controller = context.createAdaptiveTurnController({ cooldownMs: 3000 });
  const question = controller.decideTurn({
    text: "What is next?",
    pauseMs: 400,
    energyDrop: 0.85,
    fallingPitch: true
  });
  assert.equal(question.kind, "question");
  assert.equal(question.waitMs, 350);
  assert.equal(question.readyToRespond, true);
  const filler = controller.decideTurn({ text: "I wanted to check, um", pauseMs: 1000, energyDrop: 0.3 });
  assert.equal(filler.kind, "filler-hold");
  assert.equal(filler.waitMs, 2100);
  assert.equal(filler.readyToRespond, false);
  const first = controller.backchannel({
    now: 10_000, speechDurationMs: 3500, pauseMs: 250, energyDrop: 0.7, pitchSlope: -0.2
  });
  const tooSoon = controller.backchannel({
    now: 11_000, speechDurationMs: 4500, pauseMs: 250, energyDrop: 0.7, pitchSlope: -0.2
  });
  assert.equal(first.shouldBackchannel, true);
  assert.equal(tooSoon.shouldBackchannel, false);
  assert.equal(controller.recordTurn(4200, false).meanDurationMs, 4200);
});

test("Pocket Voice retains four-band baritone EQ and safe highpass parameters", () => {
  const source = fs.readFileSync(new URL("../pocket-voice-core.js", import.meta.url), "utf8");
  assert.ok(source.includes("bass.frequency.value=62;bass.Q.value=0.707;"));
  assert.ok(source.includes("warmth.frequency.value=165;warmth.gain.value=2.4;"));
  assert.ok(source.includes("mudCut.frequency.value=340;mudCut.Q.value=1.2;mudCut.gain.value=-1.2;"));
  assert.ok(source.includes("clarity.frequency.value=3100;clarity.Q.value=1.0;clarity.gain.value=2.4;"));
});
