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
 if(env.MEMORY) await env.MEMORY.put("engineering:last-report",JSON.stringify(report));
 return report;
}
