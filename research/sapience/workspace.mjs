// Offline research prototype. No language-model, network, device or action APIs.
// This operationalizes selected functional hypotheses, not subjective experience.
const VERSION = 1;
const CAPACITY = 64;
const TOPICS = Object.freeze({
  "memory.available": { sources: ["memory-check"], ttl: 60_000, priority: 3 },
  "service.available": { sources: ["service-check", "independent-check"], ttl: 60_000, priority: 4 },
  "reminder.due": { sources: ["calendar-check"], ttl: 120_000, priority: 2 },
  "task.due": { sources: ["task-check"], ttl: 120_000, priority: 1 },
});
const own = (obj, key) => Object.hasOwn(obj, key);
const validTime = n => Number.isSafeInteger(n) && n >= 0;
export function newWorkspace() {
  return { version: VERSION, cycle: 0, lastTick: null, evidence: [] };
}
function validEvidence(e) {
  return e && typeof e === "object" && own(TOPICS, e.topic) &&
    TOPICS[e.topic].sources.includes(e.source) &&
    typeof e.value === "boolean" && validTime(e.observedAt);
}
function normalize(e) {
  if (!validEvidence(e)) throw new TypeError("Unrecognized observation");
  // Explicit field selection prevents arbitrary text or instructions entering the model.
  return { topic: e.topic, source: e.source, value: e.value, observedAt: e.observedAt };
}
export function restoreWorkspace(serialized) {
  const v = JSON.parse(serialized);
  if (!v || v.version !== VERSION || !Number.isSafeInteger(v.cycle) || v.cycle < 0 ||
      !(v.lastTick === null || validTime(v.lastTick)) ||
      !Array.isArray(v.evidence) || v.evidence.length > CAPACITY ||
      (v.lastTick === null && (v.cycle !== 0 || v.evidence.length)) ||
      (v.lastTick !== null && v.cycle === 0)) throw new TypeError("Invalid research state");
  const evidence = v.evidence.map(normalize);
  if (evidence.some(e => e.observedAt > v.lastTick)) throw new TypeError("Future observation");
  return { version: VERSION, cycle: v.cycle, lastTick: v.lastTick, evidence };
}
function order(a, b) {
  return a.topic.localeCompare(b.topic) || a.source.localeCompare(b.source) ||
    a.observedAt - b.observedAt || Number(a.value) - Number(b.value);
}
export function step(state, incoming, now) {
  const old = restoreWorkspace(JSON.stringify(state));
  if (!validTime(now) || (old.lastTick !== null && now < old.lastTick) ||
      !Array.isArray(incoming) || incoming.length > CAPACITY) throw new TypeError("Invalid tick");
  const records = incoming.map(normalize);
  if (records.some(e => e.observedAt > now)) throw new TypeError("Future observation");
  const retained = [...old.evidence, ...records].filter(e => now-e.observedAt <= TOPICS[e.topic].ttl);
  // Keep only the newest report per source/topic; equal-time contradictions survive.
  const latest = new Map();
  for (const e of retained) {
    const key = e.topic + ":" + e.source;
    const prev = latest.get(key);
    if (!prev || e.observedAt > prev[0].observedAt) latest.set(key, [e]);
    else if (e.observedAt === prev[0].observedAt && !prev.some(x => x.value === e.value)) prev.push(e);
  }
  const evidence = [...latest.values()].flat().sort(order);
  if (old.cycle === Number.MAX_SAFE_INTEGER) throw new RangeError("Cycle limit");
  return { version: VERSION, cycle: old.cycle + 1, lastTick: now, evidence };
}
export function inspect(state) {
  const s = restoreWorkspace(JSON.stringify(state));
  const facts = Object.entries(TOPICS).map(([topic, spec]) => {
    const evidence = s.evidence.filter(e => e.topic === topic && s.lastTick-e.observedAt <= spec.ttl);
    const distinct = new Set(evidence.map(e => e.value));
    const status = distinct.size === 0 ? "unknown" : distinct.size > 1 ? "conflicted" :
      evidence[0].value ? "observed-true" : "observed-false";
    return { topic, status, evidence };
  });
  const attention = facts.filter(f => f.status === "conflicted" ||
    ((f.topic.endsWith(".available") && f.status === "observed-false") ||
     (f.topic.endsWith(".due") && f.status === "observed-true")))
    .sort((a,b) => Number(b.status === "conflicted") - Number(a.status === "conflicted") ||
      TOPICS[b.topic].priority - TOPICS[a.topic].priority || a.topic.localeCompare(b.topic))
    .map(f => ({ topic: f.topic, reason: f.status==="conflicted" ? "reconcile-evidence" :
      f.topic.endsWith(".available") ? "review-unavailable-component" : "review-due-item" }));
  return {
    cycle: s.cycle, asOf: s.lastTick, facts, attention,
    selfModel: {
      memory: facts.find(f=>f.topic==="memory.available").status,
      service: facts.find(f=>f.topic==="service.available").status,
      limitations: ["synthetic inputs only", "no external actions", "no measure of consciousness"]
    }
  };
}
// Proper scoring rule for *externally verified* binary outcomes. This measures
// prediction accuracy; it is not an estimate of consciousness or emotional state.
export function brierScore(predictions) {
  if (!Array.isArray(predictions) || !predictions.length) throw new TypeError("No predictions");
  const squared = predictions.map(p => {
    if (!p || !Number.isFinite(p.probability) || p.probability < 0 || p.probability > 1 ||
      typeof p.outcome !== "boolean") throw new TypeError("Invalid prediction");
    return (p.probability - Number(p.outcome)) ** 2;
  });
  return squared.reduce((a,b) => a+b, 0) / squared.length;
}
