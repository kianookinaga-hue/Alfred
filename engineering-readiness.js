// Bounded observations and review-only engineering proposals.
export function engineeringReadiness(report, optimization, previous = []) {
  const clean = Array.isArray(previous) ? previous.filter(x => x && typeof x.at === "string" && Number.isFinite(Date.parse(x.at)) && typeof x.ok === "boolean" && (x.ms === null || Number.isFinite(x.ms) && x.ms >= 0)).slice(-95) : [];
  const measurement = optimization.measurements.find(x => x.operation === "cognitive-state-kv-read");
  const ms = measurement?.elapsedMs;
  const point = { at: report.at, ok: report.ok, ms: Number.isFinite(ms) && ms >= 0 ? ms : null };
  const history = [...clean.filter(x => x.at !== report.at), point].slice(-96);
  const samples = history.filter(x => x.ms !== null).map(x => x.ms).sort((a,b)=>a-b);
  const p95 = samples.length ? samples[Math.ceil(samples.length*0.95)-1] : null;
  const proposals = [];
  if (history.slice(-3).length === 3 && history.slice(-3).every(x=>!x.ok)) proposals.push({kind:"reliability",title:"Investigate recurring diagnostic failures",evidence:"Three consecutive failed checks",approvalRequired:true});
  if (samples.length >= 8 && p95 > 250) proposals.push({kind:"performance",title:"Review KV read latency",evidence:"95th percentile exceeds provisional 250 ms budget",approvalRequired:true});
  return {version:1,at:report.at,history,sampleCount:samples.length,p95Ms:p95,proposals,release:{status:report.ok?"diagnostics-pass-only":"blocked",productionApprovalRequired:true,automaticDeployment:false,requiredEvidence:["Automated regression tests","Review of changes and permissions","Staging smoke test","Verified rollback version","Owner authorization"]}};
}
