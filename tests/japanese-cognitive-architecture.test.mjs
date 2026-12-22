import test from "node:test";
import assert from "node:assert/strict";
import {
  createPredictiveSelfModel,
  stepPredictiveModel,
  learningProgress,
  recallEpisodic,
  selectCuriosityDomain,
  summarizeSelfModel
} from "../predictive-self-model.mjs";
import {
  detectTRP,
  decideTurnTimeout,
  createBackchannelPredictor,
  createEngagementTracker
} from "../turn-timing.mjs";
import { createChaoticAgency } from "../chaotic-agency.mjs";
import { advancePredictiveCognition } from "../continuous-cognition.mjs";
import { LiveCognitiveCore, LiveTurnController, LivePresenceEngine } from "../alfred-live-cognition.mjs";

test("learning progress prefers a learnable domain over noisy and mastered domains", () => {
  let model = createPredictiveSelfModel({ dim: 4, authorizedDomains: ["learnable", "noisy", "mastered"] });
  let seed = 42;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 4 - 2;
  };
  for (let i = 0; i < 10; i++) {
    model = stepPredictiveModel(model, {
      domain: "learnable",
      vector: i < 4 ? [2, -2, 2, -2] : [0.2, 0.2, 0.2, 0.2],
      at: 1000 + i * 10
    });
    model = stepPredictiveModel(model, { domain: "mastered", vector: [0, 0, 0, 0], at: 1001 + i * 10 });
    model = stepPredictiveModel(model, { domain: "noisy", vector: [random(), random(), random(), random()], at: 1002 + i * 10 });
  }
  assert.ok(learningProgress(model.domainErrors.learnable) > 0);
  assert.equal(selectCuriosityDomain(model).domain, "learnable");
});

test("episodic recall ranks similar memories and consolidates semantic prototypes", () => {
  let model = createPredictiveSelfModel({ dim: 4, authorizedDomains: ["speech", "memory"] });
  for (let i = 0; i < 5; i++) {
    model = stepPredictiveModel(model, { id: `sp:${i}`, domain: "speech", vector: [1, 0, 0.5, 0], at: 2000 + i });
    model = stepPredictiveModel(model, { id: `mm:${i}`, domain: "memory", vector: [0, 1, 0, 0.5], at: 2100 + i });
  }
  const recalled = recallEpisodic(model, [0.95, 0.05, 0.45, 0], { limit: 2 });
  assert.equal(recalled[0].domain, "speech");
  assert.ok(recalled[0].similarity > 0.95);
  assert.equal(model.semanticPrototypes.speech.count, 5);
  assert.ok(model.semanticPrototypes.speech.vector[0] > 0.9);
});

test("proposed goals require approval and model reports no consciousness claim", () => {
  let model = createPredictiveSelfModel({ dim: 4, authorizedDomains: ["speech"] });
  for (let i = 0; i < 8; i++) {
    model = stepPredictiveModel(model, {
      domain: "speech",
      vector: i < 4 ? [3, 3, -3, -3] : [0, 0, 0, 0],
      at: 3000 + i,
      predictedProb: 0.7,
      outcome: true
    });
  }
  for (const goal of model.proposedGoals) {
    assert.equal(goal.authorized, false);
    assert.equal(goal.requiresApproval, true);
  }
  const summary = summarizeSelfModel(model);
  assert.equal(summary.consciousnessClaim, false);
  assert.ok(typeof summary.brierScore === "number" && summary.brierScore < 0.25);
});

test("TRP and FSTTM respond quickly to questions and hold for fillers or incomplete clauses", () => {
  const question = decideTurnTimeout({
    text: "Can you check the radar now?",
    pauseMs: 400,
    energyDrop: 0.8,
    fallingPitch: true
  });
  assert.equal(question.trp.kind, "question");
  assert.ok(question.waitMs <= 400);
  assert.equal(question.readyToRespond, true);
  const filler = decideTurnTimeout({
    text: "I was thinking we should check the, um",
    pauseMs: 900,
    energyDrop: 0.3
  });
  assert.equal(filler.trp.kind, "filler-hold");
  assert.ok(filler.waitMs >= 1800);
  assert.equal(filler.readyToRespond, false);
  const incomplete = detectTRP({ text: "After we deploy the worker and", pauseMs: 500 });
  assert.equal(incomplete.kind, "incomplete-clause");
  assert.equal(incomplete.isTRP, false);
});

test("backchannel predictor observes a refractory cooldown and micro-pause timing", () => {
  const predictor = createBackchannelPredictor({ cooldownMs: 3000, threshold: 0.6 });
  const first = predictor.evaluate({
    now: 10_000, speechDurationMs: 3200, pauseMs: 250, energyDrop: 0.7, pitchSlope: -0.2
  });
  const tooSoon = predictor.evaluate({
    now: 11_000, speechDurationMs: 4200, pauseMs: 250, energyDrop: 0.8, pitchSlope: -0.3
  });
  const afterCooldown = predictor.evaluate({
    now: 14_000, speechDurationMs: 6000, pauseMs: 250, energyDrop: 0.8, pitchSlope: -0.2
  });
  assert.equal(first.shouldBackchannel, true);
  assert.equal(tooSoon.shouldBackchannel, false);
  assert.equal(afterCooldown.shouldBackchannel, true);
  assert.notEqual(first.form, afterCooldown.form);
});

test("chaotic readiness is deterministic, bounded, and avoids fixed-point repetition", () => {
  const first = createChaoticAgency({ seed: 0.3719, r: 3.87 });
  const second = createChaoticAgency({ seed: 0.3719, r: 3.87 });
  const values = new Set();
  for (let i = 0; i < 20; i++) {
    const a = first.next({ freeEnergy: i % 5 === 0 ? 1.5 : 0.2, listening: true });
    const b = second.next({ freeEnergy: i % 5 === 0 ? 1.5 : 0.2, listening: true });
    assert.deepEqual(a, b);
    assert.ok(a.chaos > 0 && a.chaos < 1);
    assert.ok(a.alertness >= 0 && a.alertness <= 1);
    values.add(a.chaos);
  }
  assert.ok(values.size >= 18);
});

test("continuous cognition integrates predictive model and readiness", () => {
  const goals = [{ id: "speech", priority: 0.9, authorized: true }];
  const first = advancePredictiveCognition({}, {
    id: "e1", type: "observation", goalId: "speech", at: 5000
  }, goals);
  assert.equal(first.selfModel.steps, 1);
  assert.equal(first.selfModel.consciousnessClaim, false);
  assert.ok(first.readiness.listeningFocus > 0.5);
  const second = advancePredictiveCognition(first, {
    id: "e2", type: "outcome", goalId: "speech", status: "success", predictedProb: 0.8, at: 5500
  }, goals);
  assert.equal(second.selfModel.steps, 2);
  assert.ok(second.selfModel.brierScore < 0.1);
});

test("engagement tracker summarizes measurable turn metrics", () => {
  const tracker = createEngagementTracker({ windowSize: 4 });
  tracker.record({ durationMs: 4000, interrupted: false, backchannelCount: 2 });
  tracker.record({ durationMs: 6000, interrupted: false, backchannelCount: 1 });
  const score = tracker.score();
  assert.equal(score.turns, 2);
  assert.equal(score.meanDurationMs, 5000);
  assert.equal(score.interruptionRate, 0);
  assert.ok(score.engagement > 0.6);
});

test("live cognition persists memory and exposes abortable response completion", async () => {
  const core = new LiveCognitiveCore({ dim: 4 });
  core.step({ domain: "speech", vector: [1, 0, 0.5, 0], at: 100 });
  const restored = LiveCognitiveCore.restore(core.serialize());
  assert.equal(restored.summary().steps, 1);
  assert.equal(restored.recall([1, 0, 0.5, 0])[0].domain, "speech");

  const turn = new LiveTurnController();
  assert.equal(turn.decideTurn({ text: "Ready?", pauseMs: 400 }).kind, "question");
  let responseSignal;
  const presence = new LivePresenceEngine({
    core: restored,
    turn,
    onRespond: ({ signal }) => new Promise(resolve => {
      responseSignal = signal;
      signal.addEventListener("abort", resolve, { once: true });
    })
  });
  const response = presence.ingestTranscript({ text: "Ready?", pauseMs: 400, now: 200 });
  assert.equal(response.action, "respond");
  await Promise.resolve();
  presence.interrupt();
  assert.equal(responseSignal.aborted, true);
  await response.completion;
});
