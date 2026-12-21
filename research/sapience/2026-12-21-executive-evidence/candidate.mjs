// Research-only prototype. Not imported by the production runtime.
// The executive can propose a read-only job, but it cannot certify that job
// without the relevant, successfully retrieved evidence.
import { executiveWindow, executiveReport } from "../../../autonomous-executive.js";
import { dailyPlan } from "../../../executive-core.js";
import { incidentDenied } from "../../../incident-control.js";

const KEY = "alfred-executive-state-v1";
const JOBS = ["daily-plan", "task-review", "system-review", "idle"];
const HOUR = 3_600_000;

async function read(env, key) {
  try {
    const value = await env.MEMORY.get(key, "json");
    return { ok: true, value };
  } catch {
    return { ok: false, value: null };
  }
}

// A successful read of [] is meaningfully different from a missing value,
// malformed data or a rejected read. Freshness bounds match the current
// executive. The check list is validated before the aggregate is trusted.
export function assessEvidence(organizer, diagnostics, now) {
  const rows = organizer.ok && Array.isArray(organizer.value)
    ? organizer.value : null;
  const report = diagnostics.ok ? diagnostics.value : null;
  const at = typeof report?.at === "string" ? Date.parse(report.at) : NaN;
  const fresh = Number.isFinite(at) && at <= now && now - at < HOUR;
  const validChecks = Array.isArray(report?.checks) && report.checks.every(
    check => typeof check?.name === "string" && check.name.trim().length > 0
      && typeof check.ok === "boolean"
  );
  // Do not turn a contradictory or malformed aggregate into a factual claim.
  const usableDiagnostics = fresh && typeof report?.ok === "boolean"
    && validChecks && report.ok === report.checks.every(check => check.ok);
  return {
    plan: rows === null ? null : dailyPlan(rows, new Date(now)),
    report: usableDiagnostics ? report : null,
    organizerStatus: !organizer.ok ? "read-failed" : rows === null ? "unavailable" : "available",
    diagnosticsStatus: !diagnostics.ok ? "read-failed"
      : !report ? "unavailable" : !fresh ? "stale-or-invalid-time"
      : !usableDiagnostics ? "invalid-report" : "available"
  };
}

// The caller must inject the model and security checks. This prototype neither
// initiates external calls nor owns a scheduler, notification or mutation tool.
// The only writes are to the supplied executive ledger and existing slot guard.
export async function evidenceGatedCycle(env, store, now, epoch, choose, securityCheck, clock) {
  const slot = executiveWindow(now);
  if (!slot) return null;
  const ticket = await store.transaction(async tx => {
    if (await tx.get("executive-slot") === slot) return false;
    await tx.put("executive-slot", slot);
    return true;
  });
  if (!ticket) return null;

  const prior = await store.get(KEY) || { cycles: 0, activity: [], lastResult: null };
  const [organizer, diagnostics] = await Promise.all([
    read(env, "alfred-organizer-v1"), read(env, "engineering:last-report")
  ]);
  const evidence = assessEvidence(organizer, diagnostics, now);
  const { plan, report: engineering } = evidence;
  const availableJobs = [
    ...(plan ? ["daily-plan", "task-review"] : []),
    ...(engineering ? ["system-review"] : []), "idle"
  ];
  const context = {
    localSlot: slot,
    organizerStatus: evidence.organizerStatus,
    pendingDueTasks: plan?.tasks.length ?? null,
    appointments: plan?.appointments.length ?? null,
    conflicts: plan?.conflicts.length ?? null,
    diagnostics: engineering ? engineering.ok ? "passed" : "review-required" : "unknown",
    diagnosticsStatus: evidence.diagnosticsStatus,
    availableJobs,
    recentJobs: (prior.activity || []).slice(0, 4).map(x => ({ job: x.job, outcome: x.outcome }))
  };
  // Keep the security/epoch and slot checks of the original implementation.
  let selected;
  try { selected = await choose(env, context); } catch { selected = null; }
  const job = JOBS.includes(selected) ? selected : null;
  const security = await securityCheck();
  if (!security || incidentDenied(security) ||
      (security.revokedBefore || 0) !== (epoch || 0) ||
      executiveWindow(clock()) !== slot) return null;

  const blocked = job !== null && !availableJobs.includes(job);
  const result = blocked ? null : executiveReport(job, plan, engineering, now);
  const reason = blocked ? job === "system-review" ? evidence.diagnosticsStatus : evidence.organizerStatus : null;
  const activity = {
    at: new Date(now).toISOString(),
    job: job || "idle",
    outcome: job === null ? "model-unavailable" : blocked ? "insufficient-evidence"
      : job === "idle" ? "idle" : "completed",
    summary: blocked ? "Review not completed: required evidence was unavailable or invalid." : result?.summary || null,
    ...(reason ? { reason } : {})
  };
  const state = {
    cycles: (prior.cycles || 0) + 1,
    lastCycle: activity.at,
    activity: [activity, ...(prior.activity || [])].slice(0, 30),
    lastResult: result || prior.lastResult || null
  };
  await store.put(KEY, state);
  return state;
}
