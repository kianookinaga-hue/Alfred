// Self-contained live cognition and duplex-loop primitives for Alfred.
// These are functional engineering mechanisms, not claims of subjective
// feeling or consciousness.
const clamp01 = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
const sigmoid = value => 1 / (1 + Math.exp(-value));

export function cosineSimilarity(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA > 0 && normB > 0 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
}

export function learningProgress(errorHistory) {
  if (!Array.isArray(errorHistory) || errorHistory.length < 4) return 0;
  const mid = Math.floor(errorHistory.length / 2);
  const oldMean = errorHistory.slice(0, mid).reduce((sum, value) => sum + value, 0) / mid;
  const recent = errorHistory.slice(mid);
  const newMean = recent.reduce((sum, value) => sum + value, 0) / recent.length;
  return Number((oldMean - newMean).toFixed(6));
}

export class LiveCognitiveCore {
  constructor({
    dim = 6,
    fastTau = 2,
    slowTau = 12,
    episodicLimit = 64,
    errorWindow = 8,
    authorizedDomains = ["speech", "memory", "metacognition", "reliability", "accessibility"]
  } = {}) {
    this.dim = Math.max(2, Math.min(32, Math.round(dim)));
    this.fastTau = fastTau;
    this.slowTau = slowTau;
    this.episodicLimit = episodicLimit;
    this.errorWindow = errorWindow;
    this.authorizedDomains = new Set(authorizedDomains);
    this.stepCount = 0;
    this.fastState = new Float64Array(this.dim);
    this.slowState = new Float64Array(this.dim);
    this.precision = new Float64Array(this.dim).fill(1);
    this.domainErrors = new Map();
    this.semanticPrototypes = new Map();
    this.episodicMemory = [];
    this.workspace = { winner: null, broadcastCount: 0, history: [] };
    this.proposedGoals = [];
    this.calibration = { scored: 0, brierSum: 0 };
    this.lastFreeEnergy = 0;
  }

  _vec(input) {
    const out = new Float64Array(this.dim);
    if (!input) return out;
    for (let i = 0; i < Math.min(this.dim, input.length); i++) {
      out[i] = Number.isFinite(input[i]) ? Math.max(-10, Math.min(10, input[i])) : 0;
    }
    return out;
  }

  step({ id = null, domain = "general", vector = [], at = Date.now(), predictedProb, outcome } = {}) {
    const x = this._vec(vector);
    const authorized = this.authorizedDomains.has(domain);
    let sensoryError = 0, couplingError = 0;
    const prediction = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      prediction[i] = 0.65 * this.fastState[i] + 0.35 * this.slowState[i];
      const error = x[i] - prediction[i];
      sensoryError += this.precision[i] * error * error;
      const difference = this.fastState[i] - this.slowState[i];
      couplingError += difference * difference;
    }
    const freeEnergy = 0.5 * sensoryError + 0.05 * couplingError;
    const fastRate = 1 / this.fastTau;
    const slowRate = 1 / this.slowTau;
    for (let i = 0; i < this.dim; i++) {
      const error = x[i] - prediction[i];
      this.fastState[i] = (1 - fastRate) * this.fastState[i] +
        fastRate * (prediction[i] + this.precision[i] * error);
      this.slowState[i] = (1 - slowRate) * this.slowState[i] + slowRate * this.fastState[i];
      const targetPrecision = 1 / (1 + Math.abs(error));
      this.precision[i] = Math.max(0.25, Math.min(2, 0.9 * this.precision[i] + 0.1 * targetPrecision));
    }

    const errors = this.domainErrors.get(domain) || [];
    errors.push(Number(freeEnergy.toFixed(6)));
    if (errors.length > this.errorWindow) errors.shift();
    this.domainErrors.set(domain, errors);
    const progress = learningProgress(errors);
    const vectorArray = Array.from(x, value => Number(value.toFixed(6)));
    const episode = {
      id: id || `ep:${this.stepCount + 1}:${domain}`,
      domain,
      vector: vectorArray,
      freeEnergy: Number(freeEnergy.toFixed(6)),
      learningProgress: progress,
      at,
      authorized
    };
    this.episodicMemory.push(episode);
    if (this.episodicMemory.length > this.episodicLimit) this.episodicMemory.shift();

    const prototype = this.semanticPrototypes.get(domain);
    if (!prototype) {
      this.semanticPrototypes.set(domain, {
        vector: vectorArray.slice(),
        count: 1,
        meanFreeEnergy: episode.freeEnergy
      });
    } else {
      const count = prototype.count + 1;
      const rate = Math.max(0.05, 1 / Math.min(count, 20));
      for (let i = 0; i < this.dim; i++) {
        prototype.vector[i] = Number(((1 - rate) * prototype.vector[i] + rate * x[i]).toFixed(6));
      }
      prototype.count = count;
      prototype.meanFreeEnergy = Number(
        ((1 - rate) * prototype.meanFreeEnergy + rate * episode.freeEnergy).toFixed(6)
      );
    }

    if (typeof predictedProb === "number" && typeof outcome === "boolean") {
      const probability = clamp01(predictedProb);
      const target = outcome ? 1 : 0;
      this.calibration.scored++;
      this.calibration.brierSum += (probability - target) ** 2;
    }

    const candidates = [...this.domainErrors.entries()].map(([candidateDomain, domainErrors]) => {
      const candidateProgress = learningProgress(domainErrors);
      const latestError = domainErrors.at(-1) ?? 0;
      const isAuthorized = this.authorizedDomains.has(candidateDomain);
      const score = (isAuthorized ? 1 : 0.25) *
        (Math.max(0, candidateProgress) * 2.5 + Math.min(1, latestError / 4) * 0.25);
      return {
        domain: candidateDomain,
        score: Number(score.toFixed(6)),
        learningProgress: candidateProgress,
        freeEnergy: latestError,
        authorized: isAuthorized
      };
    });
    candidates.sort((a, b) => b.score - a.score || a.domain.localeCompare(b.domain));
    const winner = candidates[0] || null;
    if (winner && winner.domain !== this.workspace.winner?.domain) {
      this.workspace.broadcastCount++;
      this.workspace.history.push({
        domain: winner.domain,
        score: winner.score,
        step: this.stepCount + 1,
        at
      });
      if (this.workspace.history.length > 24) this.workspace.history.shift();
    }
    this.workspace.winner = winner;

    if (winner?.authorized && winner.learningProgress > 0.05 &&
        !this.proposedGoals.some(goal => goal.domain === winner.domain && !goal.resolved)) {
      this.proposedGoals.push({
        id: `goal:${winner.domain}:${this.stepCount + 1}`,
        domain: winner.domain,
        reason: "positive-learning-progress",
        score: winner.score,
        createdAt: at,
        authorized: false,
        requiresApproval: true,
        resolved: false
      });
      if (this.proposedGoals.length > 16) this.proposedGoals.shift();
    }

    this.stepCount++;
    this.lastFreeEnergy = Number(freeEnergy.toFixed(6));
    return this.summary();
  }

  recall(queryVector, { domain = null, limit = 3 } = {}) {
    const query = this._vec(queryVector);
    return this.episodicMemory
      .filter(episode => !domain || episode.domain === domain)
      .map(episode => ({
        ...episode,
        similarity: Number(cosineSimilarity(query, episode.vector).toFixed(6))
      }))
      .sort((a, b) => b.similarity - a.similarity || b.freeEnergy - a.freeEnergy)
      .slice(0, Math.max(1, Math.min(10, limit)));
  }

  bestCuriosityDomain() {
    const ranked = [...this.domainErrors.entries()]
      .filter(([domain]) => this.authorizedDomains.has(domain))
      .map(([domain, errors]) => ({ domain, learningProgress: learningProgress(errors) }))
      .sort((a, b) => b.learningProgress - a.learningProgress || a.domain.localeCompare(b.domain));
    return ranked[0] || null;
  }

  summary() {
    return {
      steps: this.stepCount,
      lastFreeEnergy: this.lastFreeEnergy,
      episodicCount: this.episodicMemory.length,
      semanticDomains: [...this.semanticPrototypes.keys()],
      workspaceWinner: this.workspace.winner,
      workspaceSwitches: this.workspace.broadcastCount,
      topCuriosityDomain: this.bestCuriosityDomain(),
      proposedGoalsPending: this.proposedGoals.filter(goal => !goal.resolved).length,
      brierScore: this.calibration.scored
        ? Number((this.calibration.brierSum / this.calibration.scored).toFixed(4))
        : null,
      consciousnessClaim: false
    };
  }

  serialize() {
    return JSON.stringify({
      dim: this.dim,
      stepCount: this.stepCount,
      fastState: Array.from(this.fastState),
      slowState: Array.from(this.slowState),
      precision: Array.from(this.precision),
      domainErrors: Object.fromEntries(this.domainErrors),
      semanticPrototypes: Object.fromEntries(this.semanticPrototypes),
      episodicMemory: this.episodicMemory,
      workspace: this.workspace,
      proposedGoals: this.proposedGoals,
      calibration: this.calibration,
      lastFreeEnergy: this.lastFreeEnergy,
      authorizedDomains: [...this.authorizedDomains]
    });
  }

  static restore(serialized) {
    const data = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
    const core = new LiveCognitiveCore({ dim: data.dim, authorizedDomains: data.authorizedDomains });
    core.stepCount = data.stepCount || 0;
    core.fastState = core._vec(data.fastState);
    core.slowState = core._vec(data.slowState);
    core.precision = core._vec(data.precision);
    core.domainErrors = new Map(Object.entries(data.domainErrors || {}));
    core.semanticPrototypes = new Map(Object.entries(data.semanticPrototypes || {}));
    core.episodicMemory = Array.isArray(data.episodicMemory) ? data.episodicMemory : [];
    core.workspace = data.workspace || { winner: null, broadcastCount: 0, history: [] };
    core.proposedGoals = Array.isArray(data.proposedGoals) ? data.proposedGoals : [];
    core.calibration = data.calibration || { scored: 0, brierSum: 0 };
    core.lastFreeEnergy = data.lastFreeEnergy || 0;
    return core;
  }
}

const FILLER_END = /\b(?:um+|uh+|er+|ah+|hmm+|well|so|like|you know|i mean|actually)\s*$/i;
const INCOMPLETE_END = /(?:,|;|:|—|-|\b(?:and|but|or|because|the|a|an|to|of|for|with|that|which|who|if|when|while)\s*)/i;

export class LiveTurnController {
  constructor({ cooldownMs = 3500, threshold = 0.62, windowSize = 8 } = {}) {
    this.cooldownMs = cooldownMs;
    this.threshold = threshold;
    this.windowSize = windowSize;
    this.lastBackchannel = -Infinity;
    this.forms = ["nod", "mm", "right", "i_see"];
    this.formIdx = 0;
    this.turns = [];
  }

  decideTurn({ text = "", pauseMs = 0, energyDrop = 0.5, fallingPitch = false } = {}) {
    const transcript = String(text ?? "").trim();
    const isQuestion = /[?？]\s*$/.test(transcript);
    const isComplete = /[.!。！]\s*$/.test(transcript);
    const isFiller = FILLER_END.test(transcript);
    const isIncomplete = INCOMPLETE_END.test(transcript);
    let logit = -1.2 + (isQuestion ? 2.6 : isComplete ? 1.6 : 0) +
      Math.min(1.8, Math.max(0, pauseMs) / 600) +
      (clamp01(energyDrop) - 0.5) * 1.2 + (fallingPitch ? 0.5 : 0);
    if (isFiller) logit -= 2.4;
    if (isIncomplete) logit -= 1.8;
    const probability = Number(sigmoid(logit).toFixed(4));
    const kind = isQuestion ? "question" : isFiller ? "filler-hold" :
      isIncomplete ? "incomplete-clause" : isComplete ? "statement" : "open";
    const waitMs = kind === "question" && probability >= 0.72 ? 350
      : kind === "statement" && probability >= 0.6 ? 550
        : kind === "filler-hold" ? 2100
          : kind === "incomplete-clause" ? 1750
            : probability >= 0.6 ? 750 : 1200;
    return { kind, probability, waitMs, readyToRespond: pauseMs >= waitMs };
  }

  backchannel({
    now = Date.now(),
    speechDurationMs = 0,
    pauseMs = 0,
    energyDrop = 0,
    pitchSlope = 0,
    isSpeaking = true
  } = {}) {
    if (!isSpeaking || now - this.lastBackchannel < this.cooldownMs || speechDurationMs < 1400) {
      return { shouldBackchannel: false, form: null, probability: 0 };
    }
    const fit = pauseMs >= 100 && pauseMs <= 650 ? 1 : pauseMs > 650 ? 0.35 : 0;
    const probability = Number(sigmoid(
      -2 + fit * 1.9 + clamp01(energyDrop) * 1.1 +
      (pitchSlope < -0.1 ? 0.8 : 0) + Math.min(0.9, speechDurationMs / 6000)
    ).toFixed(4));
    if (probability >= this.threshold) {
      this.lastBackchannel = now;
      return {
        shouldBackchannel: true,
        form: this.forms[this.formIdx++ % this.forms.length],
        probability
      };
    }
    return { shouldBackchannel: false, form: null, probability };
  }

  recordTurn(durationMs = 0, interrupted = false, backchannelCount = 0) {
    this.turns.push({
      durationMs: Math.max(0, durationMs),
      interrupted: Boolean(interrupted),
      backchannelCount
    });
    if (this.turns.length > this.windowSize) this.turns.shift();
    const meanDurationMs = Math.round(
      this.turns.reduce((sum, turn) => sum + turn.durationMs, 0) / this.turns.length
    );
    const interruptionRate = Number(
      (this.turns.filter(turn => turn.interrupted).length / this.turns.length).toFixed(3)
    );
    return { turns: this.turns.length, meanDurationMs, interruptionRate };
  }
}

export class LivePresenceEngine {
  constructor({
    core = new LiveCognitiveCore(),
    turn = new LiveTurnController(),
    seed = 0.3719,
    r = 3.87,
    tickMs = 1000,
    onRespond = async () => {},
    onBackchannel = () => {},
    onInitiative = () => {},
    onReadiness = () => {}
  } = {}) {
    this.core = core;
    this.turn = turn;
    this.chaosX = seed > 0.01 && seed < 0.99 ? seed : 0.3719;
    this.chaosR = Math.max(3.57, Math.min(3.99, r));
    this.tickMs = tickMs;
    this.onRespond = onRespond;
    this.onBackchannel = onBackchannel;
    this.onInitiative = onInitiative;
    this.onReadiness = onReadiness;
    this.timer = null;
    this.running = false;
    this.quiet = false;
    this.listening = false;
    this.activeAbort = null;
    this.lastReadiness = null;
    this.lastUserAt = 0;
  }

  _stepReadiness(freeEnergy = 0) {
    this.chaosX = this.chaosR * this.chaosX * (1 - this.chaosX);
    if (this.chaosX <= 0.0001 || this.chaosX >= 0.9999) this.chaosX = 0.3719;
    const surprise = clamp01(freeEnergy / 3);
    const perturbation = (this.chaosX - 0.5) * 0.16;
    const base = this.quiet ? 0.25 : this.listening ? 0.78 : 0.52;
    this.lastReadiness = {
      chaos: Number(this.chaosX.toFixed(6)),
      alertness: Number(clamp01(base + surprise * 0.25 + perturbation).toFixed(4)),
      listeningFocus: Number(clamp01((this.listening ? 0.85 : 0.35) + perturbation * 0.5).toFixed(4)),
      anticipation: Number(clamp01(
        0.4 + surprise * 0.35 + (this.quiet ? -0.15 : 0.05) + perturbation
      ).toFixed(4)),
      poise: Number(clamp01(0.75 - surprise * 0.15 + perturbation * 0.4).toFixed(4))
    };
    this.onReadiness(this.lastReadiness);
    return this.lastReadiness;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.tick(), this.tickMs);
    this.timer.unref?.();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.interrupt();
  }

  interrupt() {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  tick(now = Date.now()) {
    const idleSeconds = this.lastUserAt ? (now - this.lastUserAt) / 1000 : 0;
    const summary = this.core.step({
      domain: "metacognition",
      vector: [this.listening ? 1 : 0, this.quiet ? 1 : 0, Math.min(1, idleSeconds / 60), 0, 0, this.chaosX],
      at: now
    });
    const readiness = this._stepReadiness(summary.lastFreeEnergy);
    const top = summary.topCuriosityDomain;
    if (!this.quiet && !this.activeAbort && top && top.learningProgress > 0.15 && idleSeconds > 15) {
      this.onInitiative({ domain: top.domain, learningProgress: top.learningProgress, requiresApproval: true });
    }
    return { summary, readiness };
  }

  ingestTranscript({
    text = "",
    pauseMs = 0,
    speechDurationMs = 0,
    energyDrop = 0.5,
    fallingPitch = false,
    domain = "speech",
    now = Date.now()
  } = {}) {
    this.listening = true;
    this.lastUserAt = now;
    const turnDecision = this.turn.decideTurn({ text, pauseMs, energyDrop, fallingPitch });
    if (!turnDecision.readyToRespond) {
      const backchannel = this.turn.backchannel({
        now,
        speechDurationMs,
        pauseMs,
        energyDrop,
        pitchSlope: fallingPitch ? -0.2 : 0,
        isSpeaking: true
      });
      if (backchannel.shouldBackchannel) this.onBackchannel(backchannel);
      return {
        action: backchannel.shouldBackchannel ? "backchannel" : "hold",
        turnDecision,
        backchannel
      };
    }

    this.interrupt();
    const controller = new AbortController();
    this.activeAbort = controller;
    const summary = this.core.step({
      domain,
      vector: [1, turnDecision.probability, Math.min(1, speechDurationMs / 8000),
        energyDrop, fallingPitch ? 1 : 0, this.chaosX],
      at: now
    });
    const readiness = this._stepReadiness(summary.lastFreeEnergy);
    this.turn.recordTurn(speechDurationMs, false, 0);
    const completion = Promise.resolve()
      .then(() => this.onRespond({ text, turnDecision, summary, readiness, signal: controller.signal }))
      .finally(() => {
        if (this.activeAbort === controller) this.activeAbort = null;
      });
    return { action: "respond", turnDecision, summary, completion };
  }

  snapshot() {
    return {
      running: this.running,
      quiet: this.quiet,
      listening: this.listening,
      selfModel: this.core.summary(),
      readiness: this.lastReadiness
    };
  }
}
