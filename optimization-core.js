// Scheduled I/O observations for review. Budgets are provisional, in milliseconds.
const memoryReadBudgetMs = 250;

export function optimizationReport(diagnostics) {
  const memoryRead = diagnostics.checks.find(check => check.name === "memory-read");
  const elapsedMs = memoryRead?.elapsedMs;
  const measured = memoryRead?.ok && Number.isFinite(elapsedMs) && elapsedMs >= 0;
  const exceeded = measured && elapsedMs > memoryReadBudgetMs;

  return {
    version: 1,
    at: diagnostics.at,
    status: measured ? (exceeded ? "review-suggested" : "within-budget") : "insufficient-data",
    measurements: measured ? [{
      operation: "cognitive-state-kv-read",
      elapsedMs,
      budgetMs: memoryReadBudgetMs
    }] : [],
    recommendations: exceeded ? [{
      operation: "cognitive-state-kv-read",
      recommendation: "Compare repeated scheduled reads and KV service metrics before changing the storage or caching configuration.",
      approvalRequired: true
    }] : []
  };
}
