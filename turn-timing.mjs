// Deterministic turn-taking primitives for transition relevance, adaptive
// response timing, backchanneling, and measurable engagement.
const FILLER_END = /\b(?:um+|uh+|er+|ah+|hmm+|well|so|like|you know|i mean|actually|let me see|let's see)\s*$/i;
const QUESTION_END = /[?？]\s*$/;
const COMPLETE_END = /[.!。！]\s*$/;
const INCOMPLETE_CLAUSE = /(?:,|;|:|—|-|\b(?:and|but|or|because|the|a|an|to|of|for|with|that|which|who|if|when|while)\s*)/i;
const sigmoid = value => 1 / (1 + Math.exp(-value));
const clamp01 = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

export function detectTRP({ text = "", pauseMs = 0, energyDrop = 0.5, fallingPitch = false } = {}) {
  const transcript = String(text ?? "").trim();
  const isQuestion = QUESTION_END.test(transcript);
  const isComplete = COMPLETE_END.test(transcript);
  const hasFiller = FILLER_END.test(transcript);
  const isIncomplete = INCOMPLETE_CLAUSE.test(transcript);
  const wordCount = transcript ? transcript.split(/\s+/).length : 0;
  let logit = -1.2;
  if (isQuestion) logit += 2.6;
  else if (isComplete) logit += 1.6;
  if (wordCount >= 4 && !hasFiller && !isIncomplete) logit += 0.6;
  if (fallingPitch) logit += 0.5;
  logit += Math.min(1.8, Math.max(0, pauseMs) / 600);
  logit += (clamp01(energyDrop) - 0.5) * 1.2;
  if (hasFiller) logit -= 2.4;
  if (isIncomplete) logit -= 1.8;
  const probability = Number(sigmoid(logit).toFixed(4));
  const kind = isQuestion ? "question" : hasFiller ? "filler-hold" :
    isIncomplete ? "incomplete-clause" : isComplete ? "statement" : "open";
  return { probability, isTRP: probability >= 0.6, kind };
}

export function decideTurnTimeout(input = {}) {
  const trp = detectTRP(input);
  let waitMs = 850;
  let state = "wait";
  if (trp.kind === "question" && trp.probability >= 0.72) {
    waitMs = 350;
    state = "take-turn-fast";
  } else if (trp.kind === "statement" && trp.isTRP) {
    waitMs = 550;
    state = "take-turn";
  } else if (trp.kind === "filler-hold") {
    waitMs = 2100;
    state = "hold-for-speaker";
  } else if (trp.kind === "incomplete-clause") {
    waitMs = 1750;
    state = "hold-for-clause";
  } else if (trp.isTRP) {
    waitMs = 750;
    state = "take-turn";
  } else {
    waitMs = 1200;
    state = "wait";
  }
  return { state, waitMs, readyToRespond: (input.pauseMs ?? 0) >= waitMs, trp };
}

export function createBackchannelPredictor({ cooldownMs = 3500, threshold = 0.62 } = {}) {
  let lastAt = -Infinity;
  const forms = ["nod", "mm", "right", "i_see"];
  let formCursor = 0;
  return {
    reset() {
      lastAt = -Infinity;
      formCursor = 0;
    },
    evaluate({
      now = Date.now(),
      speechDurationMs = 0,
      pauseMs = 0,
      energyDrop = 0,
      pitchSlope = 0,
      isSpeaking = true
    } = {}) {
      if (!isSpeaking || now - lastAt < cooldownMs || speechDurationMs < 1400) {
        return { probability: 0, shouldBackchannel: false, form: null };
      }
      const pauseFit = pauseMs >= 100 && pauseMs <= 650 ? 1 : pauseMs > 650 ? 0.35 : 0;
      const logit = -2 + pauseFit * 1.9 + clamp01(energyDrop) * 1.1 +
        (pitchSlope < -0.1 ? 0.8 : 0) + Math.min(0.9, speechDurationMs / 6000);
      const probability = Number(sigmoid(logit).toFixed(4));
      if (probability >= threshold) {
        lastAt = now;
        const form = forms[formCursor % forms.length];
        formCursor++;
        return { probability, shouldBackchannel: true, form };
      }
      return { probability, shouldBackchannel: false, form: null };
    }
  };
}

export function createEngagementTracker({ windowSize = 8 } = {}) {
  const turns = [];
  return {
    record({ durationMs = 0, interrupted = false, backchannelCount = 0 } = {}) {
      turns.push({
        durationMs: Math.max(0, Number(durationMs) || 0),
        interrupted: Boolean(interrupted),
        backchannelCount: Math.max(0, Number(backchannelCount) || 0)
      });
      if (turns.length > windowSize) turns.shift();
    },
    score() {
      if (!turns.length) {
        return { engagement: 0.5, turns: 0, meanDurationMs: 0, interruptionRate: 0 };
      }
      const meanDurationMs = Math.round(
        turns.reduce((sum, turn) => sum + turn.durationMs, 0) / turns.length
      );
      const interruptionRate = Number(
        (turns.filter(turn => turn.interrupted).length / turns.length).toFixed(3)
      );
      const meanBackchannels = turns.reduce((sum, turn) => sum + turn.backchannelCount, 0) / turns.length;
      const engagement = clamp01(
        0.35 + Math.min(0.4, meanDurationMs / 10000) +
        Math.min(0.25, meanBackchannels * 0.1) - interruptionRate * 0.2
      );
      return {
        engagement: Number(engagement.toFixed(3)),
        turns: turns.length,
        meanDurationMs,
        interruptionRate
      };
    }
  };
}
