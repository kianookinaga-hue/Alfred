// Offline evaluation of timestamped, human-annotated speech turns.
// Does not infer speech or identity; evaluates predictions from a separate model.
export function evaluateTurns(truth,predictions,{maxDelayMs=1500}={}){
 if(!Number.isFinite(maxDelayMs)||maxDelayMs<0)throw Error("Invalid delay");
 for(const list of [truth,predictions]){
  if(!Array.isArray(list))throw Error("Expected array");
  for(const x of list)if(!Number.isFinite(x.at)||x.at<0)throw Error("Invalid timestamp");
 }
 for(const x of truth)if(typeof x.addressed!=="boolean")throw Error("Missing human annotation");
 const expected=truth.filter(x=>x.addressed).sort((a,b)=>a.at-b.at);
 const excluded=truth.filter(x=>!x.addressed);
 const used=new Set(),latencies=[];
 let falseReplies=0;
 for(const p of [...predictions].sort((a,b)=>a.at-b.at)){
  const candidates=expected.map((x,i)=>({x,i})).filter(({x,i})=>!used.has(i)&&p.at>=x.at&&p.at-x.at<=maxDelayMs);
  const match=candidates.at(-1);
  const conflicting=excluded.some(x=>x.at<=p.at&&p.at-x.at<=maxDelayMs&&(!match||x.at>=match.x.at));
  if(!match||conflicting){falseReplies++;continue}
  used.add(match.i);latencies.push(p.at-match.x.at);
 }
 return {expected:expected.length,correct:used.size,missed:expected.length-used.size,falseReplies,latencies,pass:used.size===expected.length&&falseReplies===0};
}
