// Offline research-only estimator. No I/O, model calls, user data, actions,
// or live-system integration. Fixed hypotheses are not learned safeguards.
export const HAZARD = 0.05;
export const MAX_OBSERVATIONS = 64;
export const FRESH_MS = 35 * 60_000;
const MIN_OBSERVATIONS = 3;
const validTime = x => Number.isSafeInteger(x) && x >= 0;

function validate(observations, issuedAt) {
  if (!validTime(issuedAt) || !Array.isArray(observations) ||
      observations.length > MAX_OBSERVATIONS) throw new TypeError("Invalid bounded history");
  let prev = -1;
  for (const o of observations) {
    if (!o || !validTime(o.at) || o.at <= prev || o.at > issuedAt ||
        typeof o.ok !== "boolean") throw new TypeError("Invalid or non-chronological observation");
    prev = o.at;
  }
  return observations.length >= MIN_OBSERVATIONS &&
    issuedAt - observations.at(-1).at <= FRESH_MS;
}
const likelihood = (mean, y) => y ? mean : 1 - mean;

// A finite-history Bayesian mixture over possible lengths of the current
// regime. At each verified check, assume a fixed probability that a new
// regime begins. New regimes use a Beta(1,1) prior. Update using only
// observations available at issuance; do not infer outcomes from absence.
// This is a simplified binary model, not a model of human consciousness.
export function forecastChangeSensitive(observations, issuedAt) {
  if (!validate(observations, issuedAt)) return null;
  let hypotheses = [{weight: 1, successes: 0, failures: 0}];
  for (const {ok} of observations) {
    const y = Number(ok);
    // Reset branch, marginalized over all previous run lengths (weight sum 1).
    const next = [{weight: HAZARD * 0.5, successes: y, failures: 1 - y}];
    for (const h of hypotheses) {
      const mean = (1 + h.successes) / (2 + h.successes + h.failures);
      next.push({weight: (1 - HAZARD) * h.weight * likelihood(mean, ok),
        successes: h.successes + y, failures: h.failures + 1 - y});
    }
    const mass = next.reduce((sum,h) => sum + h.weight, 0);
    hypotheses = next.map(h => ({...h,weight:h.weight / mass}));
  }
  const posteriorMean = hypotheses.reduce((sum,h) =>
    sum + h.weight * (1 + h.successes) / (2 + h.successes + h.failures), 0);
  return {
    probability: (1 - HAZARD) * posteriorMean + HAZARD * 0.5,
    lastObservationResetProbability: hypotheses[0].weight,
    observations: observations.length,
    issuedAt
  };
}

// Additional strong, fixed comparator: weighted observations with an
// eight-observation half-life and the same Beta(1,1) smoothing.
export function forecastRecency(observations, issuedAt) {
  if (!validate(observations, issuedAt)) return null;
  let total = 0, successes = 0;
  observations.forEach((o,i) => {
    const w = 2 ** (-(observations.length - i - 1) / 8);
    total += w;
    successes += w * Number(o.ok);
  });
  return (successes + 1) / (total + 2);
}
