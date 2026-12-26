// Research-only wrapper, not imported by the application.
// Replaying an event must be idempotent for event effects, not for the
// current assessment of permissions, relevance and priority.
import { advanceCognition } from "../../continuous-cognition.mjs";
import { evaluateInitiative } from "../../japan-cognitive-core.mjs";

const HOUR = 3_600_000;

function activeGoals(goals) {
  if (!Array.isArray(goals)) throw new TypeError("Expected authoritative goal snapshot");
  const ids = new Set();
  for (const goal of goals) {
    if (typeof goal?.id !== "string" || !goal.id || ids.has(goal.id))
      throw new TypeError("Invalid or ambiguous goal snapshot");
    ids.add(goal.id);
  }
  return goals.filter(g => g.authorized === true && !g.completed);
}

/**
 * In-memory research controller. Caller provides a trusted, current goal
 * snapshot and trusted nondecreasing assessment time on every call, including
 * retries. A retry never appends an observation or counts an outcome again
 * within the baseline's retained replay window.
 *
 * Active evidence and prediction counters are discarded for closed/revoked
 * goals. Historical generic outcome log is preserved; this is not an erasure API.
 * No external calls, side effects, scheduler, or action execution are introduced.
 */
export function advanceWithRevalidation(previous = {}, event, goals, now) {
  if (!event || !Number.isFinite(event.at) || !Number.isFinite(now)
      || now < event.at || now < (previous.assessedAt ?? previous.at ?? -Infinity))
    throw new RangeError("Invalid or regressing assessment clock");

  const current = activeGoals(goals);
  const allowed = new Set(current.map(g => g.id));

  // Use the existing, tested transition logic for event processing. On a
  // replay it returns the old state; that state is not a fresh decision.
  const state = advanceCognition(previous, event, current);
  const observations = (state.observations || []).filter(o =>
    allowed.has(o.goalId) && Number.isFinite(o.at) && o.at <= now && now - o.at < HOUR);
  const predictions = Object.fromEntries(Object.entries(state.predictions || {})
    .filter(([id]) => allowed.has(id)));

  // Reconstruct rather than trust the cached assessment. The last event time
  // is unchanged on replay; assessedAt tracks the decision clock separately.
  const assessment = evaluateInitiative({
    observations, goals: current, now, lastAction: state.lastAction || 0
  });
  return { ...state, assessedAt: now, observations, predictions, assessment };
}
