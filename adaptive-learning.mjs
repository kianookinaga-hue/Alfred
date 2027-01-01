// V25: bounded, deterministic learning from previously issued forecasts and
// typed records. No model calls, private transcripts, or external actions.
const DAY=86400000, DAY_LIMIT=30, MAX_COUNT=1000000;
export const EXPERTS=Object.freeze(["history","recent","transition","neutral"]);
const count=x=>Number.isSafeInteger(x)&&x>=0?Math.min(x,MAX_COUNT):0;
const probability=x=>Number.isFinite(x)&&x>=0&&x<=1;
const dayOf=t=>Math.floor(t/DAY);
const categories=Object.freeze(["transcript","continuity","action","repetition","correction"]);
const keys=Object.freeze(["diagnostics:passed","diagnostics:review","diagnostics:unknown","desktop:connected","desktop:stale","desktop:unknown","organizer:reviewed","organizer:conflict","organizer:due",...categories.map(x=>"feedback:"+x),"voice:receipt","voice:initiative","research:completed","research:unavailable","reflection:completed","reflection:unchanged","reflection:unavailable"]);
const KEYSET=new Set(keys);
export function restoreLearning(old,episodes,now){
 const day=dayOf(now),byDay=new Map();
 for(const b of Array.isArray(old?.days)?old.days.slice(-DAY_LIMIT):[]){
  if(!Number.isSafeInteger(b?.day)||b.day>day||b.day<day-DAY_LIMIT+1||byDay.has(b.day))continue;
  const counts={};for(const key of keys){const n=count(b.counts?.[key]);if(n)counts[key]=n;}
  byDay.set(b.day,{day:b.day,counts});
 }
 const stats={};
 for(const id of EXPERTS){const s=old?.stats?.[id];stats[id]={n:count(s?.n),loss:probability(s?.loss)?s.loss:null};if(stats[id].loss===null)stats[id].n=0;}
 const learning={days:[...byDay.values()].sort((a,b)=>a.day-b.day),stats,compared:count(old?.compared),baselineError:Number.isFinite(old?.baselineError)&&old.baselineError>=0?Math.min(old.baselineError,count(old.compared)):0,adaptiveError:Number.isFinite(old?.adaptiveError)&&old.adaptiveError>=0?Math.min(old.adaptiveError,count(old.compared)):0,lastStrategy:EXPERTS.includes(old?.lastStrategy)?old.lastStrategy:"history"};
 // Backfill only retained, already validated V24 episodes on first migration.
 if(!old)for(const e of episodes)remember(learning,e.kind,e.status,e.at);
 return learning;
}
export function remember(learning,kind,status,at){
 const key=kind+":"+status;if(!KEYSET.has(key))return;
 const day=dayOf(at);let bucket=learning.days.at(-1);
 if(bucket?.day!==day){bucket={day,counts:{}};learning.days.push(bucket);learning.days=learning.days.filter(b=>b.day>day-DAY_LIMIT).slice(-DAY_LIMIT);}
 bucket.counts[key]=Math.min(MAX_COUNT,(bucket.counts[key]||0)+1);
}
function laplace(values){return (values.filter(Boolean).length+1)/(values.length+2);}
export function issueForecast(learning,outcomes){
 const last=outcomes.at(-1),transitions=outcomes.slice(1).filter((_,i)=>outcomes[i]===last);
 const experts={history:laplace(outcomes),recent:laplace(outcomes.slice(-4)),transition:laplace(transitions),neutral:.5};
 let chosen="history";
 if(learning.stats.history.n>=6){
  for(const id of EXPERTS.slice(1)){
   const a=learning.stats[id],b=learning.stats[chosen];
   if(a.n>=6&&a.loss+.015<b.loss)chosen=id;
  }
 }
 learning.lastStrategy=chosen;
 // Conservative blend retains the historical baseline component.
 return {probability:chosen==="history"?experts.history:.8*experts[chosen]+.2*experts.history,experts,strategy:chosen};
}
export function restoreExperts(p){
 return p&&EXPERTS.every(id=>probability(p.experts?.[id]))&&EXPERTS.includes(p.strategy)?{experts:Object.fromEntries(EXPERTS.map(id=>[id,p.experts[id]])),strategy:p.strategy}:{};
}
export function scoreForecast(learning,p,ok){
 if(!restoreExperts(p).experts)return; // V24 pending forecasts have no competitor receipts.
 const outcome=Number(ok);
 for(const id of EXPERTS){const s=learning.stats[id],loss=(p.experts[id]-outcome)**2;s.loss=s.n?(.8*s.loss+.2*loss):loss;s.n=Math.min(MAX_COUNT,s.n+1);}
 if(learning.compared<MAX_COUNT){
  learning.compared++;learning.baselineError+=(p.experts.history-outcome)**2;learning.adaptiveError+=(p.probability-outcome)**2;
 }
}
export function recentFeedback(learning,category,now){
 if(!categories.includes(category)||!learning)return 0;
 const day=dayOf(now);
 return (learning.days||[]).filter(b=>b.day>=day-6&&b.day<=day).reduce((n,b)=>n+count(b.counts?.["feedback:"+category]),0);
}
export function learningView(learning,now){
 const days=learning.days,compared=learning.compared;
 const round=n=>+n.toFixed(4);
 return {days:days.length,events:days.reduce((n,b)=>n+Object.values(b.counts).reduce((a,v)=>a+v,0),0),
  feedback:Object.fromEntries(categories.map(c=>[c,recentFeedback(learning,c,now)])),
  compared,strategy:learning.lastStrategy,
  baselineBrier:compared?round(learning.baselineError/compared):null,adaptiveBrier:compared?round(learning.adaptiveError/compared):null,
  strategies:EXPERTS.map(id=>({id,scored:learning.stats[id].n,recentBrier:learning.stats[id].loss===null?null:round(learning.stats[id].loss)}))};
}
// Only consider explicitly eligible, existing interests. No new requests.
export function adaptiveCuriosity(workspace,eligible,now){
 if(!workspace?.feedback||now-workspace.feedback.at>35*60000||workspace.feedback.at>now)return null;
 const {category}=workspace.feedback;
 if(recentFeedback(workspace.learning,category,now)<2)return null;
 const topics={transcript:"speech",continuity:"memory",action:"reliability",repetition:"metacognition",correction:"metacognition"};
 const topic=Object.hasOwn(topics,category)?topics[category]:null;
 return eligible.find(i=>i.topic===topic)||null;
}
