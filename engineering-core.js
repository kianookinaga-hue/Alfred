import { engineeringReadiness } from "./engineering-readiness.js";
import { optimizationReport } from "./optimization-core.js";

// Scheduled diagnostics measure binding availability and a cognitive state read.
export async function engineeringCheck(env) {
  const checks = [];
  for (const name of ["AI", "MEMORY", "ASSETS", "SPEECH_BRIDGE"]) {
    checks.push({
      name,
      ok: Boolean(env[name]),
      recommendation: env[name] ? null : "Verify binding configuration"
    });
  }

  if (env.MEMORY) {
    const started = Date.now();
    try {
      await env.MEMORY.get("alfred-state");
      checks.push({ name: "memory-read", ok: true, elapsedMs: Date.now() - started });
    } catch {
      checks.push({
        name: "memory-read",
        ok: false,
        recommendation: "Inspect KV availability and permissions"
      });
    }
  }

  const report = {
    version: 1,
    at: new Date().toISOString(),
    ok: checks.every(check => check.ok),
    checks
  };

  if (env.MEMORY) {
    await env.MEMORY.put("engineering:last-report", JSON.stringify(report));
    await env.MEMORY.put("engineering:repair-plan", JSON.stringify(repairPlan(report)));
    const optimization = optimizationReport(report);
    await env.MEMORY.put("engineering:optimization-report", JSON.stringify(optimization));
    const prior = await env.MEMORY.get("engineering:readiness", "json");
    await env.MEMORY.put("engineering:readiness", JSON.stringify(engineeringReadiness(report, optimization, prior?.history)));
  }

  return report;
}

export function repairPlan(report) {
  const remedies = {
    AI: "Check Workers AI binding and service availability",
    MEMORY: "Review configured KV namespace and binding",
    ASSETS: "Verify static asset deployment",
    SPEECH_BRIDGE: "Review Durable Object binding and migration status",
    "memory-read": "Review KV read errors and service availability"
  };

  return {
    version: 1,
    at: report.at,
    status: report.ok ? "healthy" : "review-required",
    actions: report.checks.filter(check => !check.ok).map(check => ({
      component: check.name,
      recommendation: remedies[check.name] || "Review component diagnostics",
      approvalRequired: true
    }))
  };
}
