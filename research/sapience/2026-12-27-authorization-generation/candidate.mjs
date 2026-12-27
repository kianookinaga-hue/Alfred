// Research-only, opt-in. A current permission snapshot and a source-attached
// authorization generation are independent inputs, NOT bearer credentials.
// No external I/O, scheduling, actions, persistent storage or permission grants.
import { advanceWithRevalidation } from "../2026-12-26-goal-revalidation/candidate.mjs";
import { evaluateInitiative } from "../../japan-cognitive-core.mjs";

const TTL = 3_600_000;
const generationValid = value => typeof value === "string"
  && value.length >= 1 && value.length <= 128 && value.trim() === value;

function currentGenerations(goals) {
  if (!Array.isArray(goals)) throw new TypeError("Expected authoritative goal snapshot");
  const seen = new Set(), current = new Map();
  for (const goal of goals) {
    if (typeof goal?.id !== "string" || !goal.id || seen.has(goal.id))
      throw new TypeError("Invalid or ambiguous goal identity");
    seen.add(goal.id);
    if (goal.authorized !== true || goal.completed) continue;
    if (!generationValid(goal.generation))
      throw new TypeError("Missing or invalid active authorization generation");
    current.set(goal.id,goal.generation);
  }
  return current;
}

function validateEvent(event, previous, now) {
  if (!event || typeof event.id !== "string" || !event.id
    || !["observation","outcome","tick"].includes(event.type)
    || !Number.isFinite(event.at))
    throw new TypeError("Invalid cognitive event");
  if (event.type === "outcome" && !["success","failure","unknown"].includes(event.status))
    throw new TypeError("Invalid outcome");
  if (!Number.isFinite(now) || now < event.at || now < (previous.assessedAt ?? previous.at ?? -Infinity))
    throw new RangeError("Invalid or regressing assessment clock");
}

/**
 * Caller is responsible for the authenticity, freshness and atomicity of both
 * inputs. The authority must issue a new per-goal generation for every grant,
 * regrant or material scope change, never reuse it, and bind receipts to it at
 * acquisition, not at delivery. IDs must be globally unique per event.
 *
 * A change in generation invalidates active memories and prediction counters,
 * including when the intermediate revocation was never observed. Legacy
 * unversioned state cannot be safely relabeled, so its active memory is reset.
 * Rejected receipts do not alter history, seen IDs, or the accepted-event clock;
 * they DO cause reconciliation against the latest supplied permission snapshot.
 */
export function advanceGenerationAware(previous = {}, event, goals, now) {
  validateEvent(event,previous,now);
  const current = currentGenerations(goals);
  const prior = previous.goalGenerations;
  const retain = new Set([...current].filter(([id,generation]) =>
    prior != null && typeof prior === "object" && Object.hasOwn(prior,id)
      && prior[id] === generation).map(([id])=>id));

  const clean = {
    ...previous,
    observations: (previous.observations || []).filter(o =>
      retain.has(o.goalId) && Number.isFinite(o.at) && o.at <= now && now-o.at < TTL),
    predictions: Object.fromEntries(Object.entries(previous.predictions || {})
      .filter(([id])=>retain.has(id)))
  };

  const allowed = event.type === "tick" || (current.has(event.goalId)
    && generationValid(event.generation) && current.get(event.goalId) === event.generation);
  let state, receiptStatus;
  if (allowed) {
    receiptStatus = (clean.seen || []).includes(event.id) ? "duplicate" : "accepted";
    state = advanceWithRevalidation(clean,event,goals,now);
  } else {
    receiptStatus = "rejected-generation";
    // In particular: no artificial tick ID or event time on a rejected receipt.
    // Reassess retained current evidence without adding the rejected event.
    state = {
      ...clean, seen:clean.seen || [], reflection:clean.reflection || {},
      lastAction:clean.lastAction || 0, assessedAt:now,
      assessment:evaluateInitiative({
        observations:clean.observations,goals,now,lastAction:clean.lastAction || 0
      })
    };
  }
  return { state:{...state,goalGenerations:Object.fromEntries(current)}, receiptStatus };
}
