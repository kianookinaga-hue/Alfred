// Read-only engineering diagnostics. No code execution or deployment authority.
export async function engineeringCheck(env) {
 const checks = [];
 for (const name of ["AI","MEMORY","ASSETS","SPEECH_BRIDGE"]) {
  checks.push({name,ok:Boolean(env[name]),recommendation:env[name]?null:"Verify binding configuration"});
 }
 if(env.MEMORY){
  try { await env.MEMORY.get("alfred-state"); checks.push({name:"memory-read",ok:true}); }
  catch { checks.push({name:"memory-read",ok:false,recommendation:"Inspect KV availability and permissions"}); }
 }
 const report={version:1,at:new Date().toISOString(),ok:checks.every(c=>c.ok),checks};
 if(env.MEMORY) { await env.MEMORY.put("engineering:last-report",JSON.stringify(report)); await env.MEMORY.put("engineering:repair-plan",JSON.stringify(repairPlan(report))); }
 return report;
}

// Deterministic repair proposals; never executes commands or changes permissions.
export function repairPlan(report) {
 const remedies={AI:"Check Workers AI binding and service availability",MEMORY:"Review configured KV namespace and binding",ASSETS:"Verify static asset deployment",SPEECH_BRIDGE:"Review Durable Object binding and migration status","memory-read":"Review KV read errors and service availability"};
 return {version:1,at:report.at,status:report.ok?"healthy":"review-required",actions:report.checks.filter(c=>!c.ok).map(c=>({component:c.name,recommendation:remedies[c.name]||"Review component diagnostics",approvalRequired:true}))};
}
