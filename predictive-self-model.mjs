// A deterministic predictive model and bounded memory system. It is not
// evidence of subjective consciousness, sentience, or phenomenal experience.
export const PREDICTIVE_MODEL_VERSION = 1;
const FAST_TAU = 2;
const SLOW_TAU = 12;
const EPISODIC_LIMIT = 64;
const ERROR_WINDOW = 8;
const MIN_VEC = 2;
const MAX_VEC = 32;
const clamp01 = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
const finiteVec = (array, dim) => {
  const out = new Float64Array(dim);
  if (!Array.isArray(array) && !(array instanceof Float64Array) && !(array instanceof Float32Array)) return out;
  for (let i = 0; i < Math.min(dim, array.length); i++) {
    out[i] = Number.isFinite(array[i]) ? Math.max(-10, Math.min(10, array[i])) : 0;
  }
  return out;
};
const toArray = typed => Array.from(typed, value => Number(value.toFixed(6)));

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

export function createPredictiveSelfModel({
  dim = 6,
  authorizedDomains = ["speech", "memory", "metacognition", "reliability", "accessibility"]
} = {}) {
  const size = Math.max(MIN_VEC, Math.min(MAX_VEC, Math.round(dim)));
  const domains = Array.isArray(authorizedDomains)
    ? authorizedDomains.filter(domain => typeof domain === "string" && domain.trim())
    : [];
  return {
    version: PREDICTIVE_MODEL_VERSION,
    dim: size,
    step: 0,
    fastState: new Array(size).fill(0),
    slowState: new Array(size).fill(0),
    precision: new Array(size).fill(1),
    domainErrors: {},
    semanticPrototypes: {},
    episodicMemory: [],
    workspace: { winner: null, broadcastCount: 0, history: [] },
    proposedGoals: [],
    calibration: { scored: 0, brierSum: 0 },
    lastFreeEnergy: 0,
    authorizedDomains: domains.slice(0, 32)
  };
}

function computeFreeEnergy(observation, prediction, precision, fast, slow) {
  let sensoryTerm = 0, couplingTerm = 0;
  for (let i = 0; i < observation.length; i++) {
    const error = observation[i] - prediction[i];
    sensoryTerm += precision[i] * error * error;
    const difference = fast[i] - slow[i];
    couplingTerm += difference * difference;
  }
  return 0.5 * sensoryTerm + 0.05 * couplingTerm;
}

export function learningProgress(errorHistory) {
  if (!Array.isArray(errorHistory) || errorHistory.length < 4) return 0;
  const mid = Math.floor(errorHistory.length / 2);
  const oldMean = errorHistory.slice(0, mid).reduce((sum, value) => sum + value, 0) / mid;
  const recent = errorHistory.slice(mid);
  const newMean = recent.reduce((sum, value) => sum + value, 0) / recent.length;
  return Number((oldMean - newMean).toFixed(6));
}

export function stepPredictiveModel(state, observation = {}) {
  if (!state || state.version !== PREDICTIVE_MODEL_VERSION) {
    throw new TypeError("Invalid predictive self-model state");
  }
  const dim = state.dim;
  const domain = typeof observation.domain === "string" && observation.domain.trim()
    ? observation.domain.trim().slice(0, 64)
    : "general";
  const authorized = state.authorizedDomains.includes(domain);
  const at = Number.isFinite(observation.at) ? observation.at : Date.now();
  const vector = finiteVec(observation.vector, dim);
  const fast = finiteVec(state.fastState, dim);
  const slow = finiteVec(state.slowState, dim);
  const precision = finiteVec(state.precision, dim);
  const prediction = Float64Array.from(fast, (value, i) => 0.65 * value + 0.35 * slow[i]);
  const freeEnergy = computeFreeEnergy(vector, prediction, precision, fast, slow);
  const nextFast = new Float64Array(dim);
  const nextSlow = new Float64Array(dim);
  const nextPrecision = new Float64Array(dim);
  const fastRate = 1 / FAST_TAU;
  const slowRate = 1 / SLOW_TAU;
  for (let i = 0; i < dim; i++) {
    const error = vector[i] - prediction[i];
    nextFast[i] = (1 - fastRate) * fast[i] +
      fastRate * (prediction[i] + precision[i] * error);
    nextSlow[i] = (1 - slowRate) * slow[i] + slowRate * nextFast[i];
    const targetPrecision = 1 / (1 + Math.abs(error));
    nextPrecision[i] = Math.max(0.25, Math.min(2, 0.9 * precision[i] + 0.1 * targetPrecision));
  }

  const domainErrors = { ...state.domainErrors };
  const nextErrors = [...(Array.isArray(domainErrors[domain]) ? domainErrors[domain] : []),
    Number(freeEnergy.toFixed(6))].slice(-ERROR_WINDOW);
  domainErrors[domain] = nextErrors;
  const progress = learningProgress(nextErrors);
  const episode = {
    id: typeof observation.id === "string" && observation.id
      ? observation.id.slice(0, 80)
      : `ep:${state.step + 1}:${domain}`,
    domain,
    vector: toArray(vector),
    freeEnergy: Number(freeEnergy.toFixed(6)),
    learningProgress: progress,
    at,
    authorized
  };
  const episodicMemory = [...state.episodicMemory, episode].slice(-EPISODIC_LIMIT);

  const semanticPrototypes = { ...state.semanticPrototypes };
  const prototype = semanticPrototypes[domain];
  if (!prototype) {
    semanticPrototypes[domain] = {
      vector: toArray(vector),
      count: 1,
      meanFreeEnergy: episode.freeEnergy
    };
  } else {
    const count = prototype.count + 1;
    const rate = Math.max(0.05, 1 / Math.min(count, 20));
    const merged = Float64Array.from(vector, (value, i) => (1 - rate) * prototype.vector[i] + rate * value);
    semanticPrototypes[domain] = {
      vector: toArray(merged),
      count,
      meanFreeEnergy: Number(
        ((1 - rate) * prototype.meanFreeEnergy + rate * episode.freeEnergy).toFixed(6)
      )
    };
  }

  let calibration = { ...state.calibration };
  if (typeof observation.predictedProb === "number" && typeof observation.outcome === "boolean") {
    const probability = clamp01(observation.predictedProb);
    const target = observation.outcome ? 1 : 0;
    calibration = {
      scored: calibration.scored + 1,
      brierSum: Number((calibration.brierSum + (probability - target) ** 2).toFixed(6))
    };
  }

  const candidates = Object.entries(domainErrors).map(([candidateDomain, errors]) => {
    const candidateProgress = learningProgress(errors);
    const latestError = errors.at(-1) ?? 0;
    const isAuthorized = state.authorizedDomains.includes(candidateDomain);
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
  const switched = winner && winner.domain !== (state.workspace?.winner?.domain || null);
  const workspace = {
    winner,
    broadcastCount: state.workspace.broadcastCount + (switched ? 1 : 0),
    history: switched
      ? [...state.workspace.history, { domain: winner.domain, score: winner.score, step: state.step + 1, at }].slice(-24)
      : state.workspace.history
  };
  const proposedGoals = [...state.proposedGoals];
  if (winner?.authorized && winner.learningProgress > 0.05 &&
      !proposedGoals.some(goal => goal.domain === winner.domain && !goal.resolved)) {
    proposedGoals.push({
      id: `goal:${winner.domain}:${state.step + 1}`,
      domain: winner.domain,
      reason: "positive-learning-progress",
      score: winner.score,
      createdAt: at,
      authorized: false,
      requiresApproval: true,
      resolved: false
    });
  }

  return {
    ...state,
    step: state.step + 1,
    fastState: toArray(nextFast),
    slowState: toArray(nextSlow),
    precision: toArray(nextPrecision),
    domainErrors,
    semanticPrototypes,
    episodicMemory,
    workspace,
    proposedGoals: proposedGoals.slice(-16),
    calibration,
    lastFreeEnergy: Number(freeEnergy.toFixed(6))
  };
}

export function recallEpisodic(state, queryVector, { domain = null, limit = 3 } = {}) {
  if (!state?.episodicMemory?.length) return [];
  const query = finiteVec(queryVector, state.dim);
  return state.episodicMemory
    .filter(episode => !domain || episode.domain === domain)
    .map(episode => ({
      ...episode,
      similarity: Number(cosineSimilarity(query, episode.vector).toFixed(6))
    }))
    .sort((a, b) => b.similarity - a.similarity || b.freeEnergy - a.freeEnergy)
    .slice(0, Math.max(1, Math.min(10, limit)));
}

export function selectCuriosityDomain(state) {
  const ranked = Object.entries(state?.domainErrors || {})
    .filter(([domain]) => state.authorizedDomains.includes(domain))
    .map(([domain, errors]) => ({
      domain,
      learningProgress: learningProgress(errors),
      meanError: Number((errors.reduce((sum, value) => sum + value, 0) / Math.max(1, errors.length)).toFixed(6))
    }))
    .sort((a, b) => b.learningProgress - a.learningProgress || a.domain.localeCompare(b.domain));
  return ranked[0] || null;
}

export function summarizeSelfModel(state) {
  const brierScore = state?.calibration?.scored
    ? Number((state.calibration.brierSum / state.calibration.scored).toFixed(4))
    : null;
  return {
    version: PREDICTIVE_MODEL_VERSION,
    steps: state?.step ?? 0,
    lastFreeEnergy: state?.lastFreeEnergy ?? 0,
    episodicCount: state?.episodicMemory?.length ?? 0,
    semanticDomains: Object.keys(state?.semanticPrototypes || {}),
    workspaceWinner: state?.workspace?.winner ?? null,
    workspaceSwitches: state?.workspace?.broadcastCount ?? 0,
    topCuriosityDomain: selectCuriosityDomain(state),
    proposedGoalsPending: (state?.proposedGoals || []).filter(goal => !goal.resolved).length,
    brierScore,
    consciousnessClaim: false,
    note: "Functional predictive-processing and memory metrics only; not evidence of subjective consciousness."
  };
}
