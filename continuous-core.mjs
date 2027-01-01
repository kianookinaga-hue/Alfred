// V28 server-side event-driven cognitive controller. All allowed work is a
// deterministic, read-only review of already acquired evidence. No new model,
// network, notification, scheduling, or tool calls. Review != issue resolved.
const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,FRESH=35*MIN,COOLDOWN=MIN,MAX=1000000;
const SPECS=Object.freeze({
 diagnostic:{priority:100,label:"recorded engineering diagnostic",action:"review-failed-checks"},
 conflict:{priority:90,label:"calendar conflict",action:"review-overlaps"},
 source:{priority:85,label:"snapshot availability",action:"review-read-errors"},
 correction:{priority:80,label:"owner correction signal",action:"review-feedback"},
 tasks:{priority:65,label:"saved task priorities",action:"review-ranked-tasks"},
 desktop:{priority:55,label:"Batcomputer connection",action:"review-heartbeat"}
});
const IDS=Object.keys(SPECS);
const known=id=>Object.hasOwn(SPECS,id);
const STATUSES=["pending","reviewed","blocked","resolved","expired"];
const CORRECTIONS=["transcript","continuity","action","repetition","correction"];
const time=t=>Number.isSafeInteger(t)&&t>=0;
const fresh=(t,now,max)=>time(t)&&t<=now&&now-t<max;
const count=n=>Number.isSafeInteger(n)&&n>=0?Math.min(n,MAX):0;
const inc=(s,k)=>s[k]=Math.min(MAX,s[k]+1);
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
const hash=(v,fallback)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)?v:fallback;
const signature=v=>typeof v==="string"&&/^[a-z0-9:-]{1,100}$/.test(v);
function worldModel(world,readErrors,workspace,now){
 const d=world?.diagnostics,b=world?.desktop,o=world?.organizer,m=world?.memory,f=workspace?.feedback;
 const diag=fresh(d?.checkedAt,now,HOUR)&&["passed","review-required"].includes(d.state)?d.state:"unknown";
 const desktop=fresh(b?.lastSync,now,2*MIN)&&b.state==="connected"?"connected":fresh(b?.lastSync,now,365*DAY)&&b.state==="stale"?"stale":"unknown";
 return {at:now,diagnostic:{state:diag,at:diag==="unknown"?null:d.checkedAt,failed:diag==="unknown"?null:Array.isArray(d.failed)?Math.min(12,d.failed.length):null},
  desktop:{state:desktop,at:desktop==="unknown"?null:b.lastSync},
  organizer:o&&[o.tasks,o.appointments,o.conflicts].every(validCount)?{tasks:count(o.tasks),appointments:count(o.appointments),conflicts:count(o.conflicts)}:null,
  memory:{history:validCount(m?.history)?count(m.history):null,facts:validCount(m?.facts)?count(m.facts):null,notes:validCount(m?.notes)?count(m.notes):null},
  readErrors:validCount(readErrors)?count(readErrors):null,
  feedback:fresh(f?.at,now,FRESH)&&CORRECTIONS.includes(f.category)?{category:f.category,at:f.at}:null};
}
function conditions(w,hashes){
 const o=w.organizer,d=w.diagnostic,b=w.desktop,f=w.feedback;
 const oh=hash(hashes?.organizer,o?"counts:"+o.tasks+":"+o.appointments+":"+o.conflicts:"unknown");
 const dh=hash(hashes?.diagnostics,"checks:"+d.state+":"+d.failed);
 return {
  diagnostic:d.state==="review-required"?{state:"active",key:dh}:d.state==="passed"?{state:"clear"}:{state:"unknown"},
  conflict:o?o.conflicts?{state:"active",key:oh}:{state:"clear"}:{state:"unknown"},
  source:w.readErrors===null?{state:"unknown"}:w.readErrors>0?{state:"active",key:"errors:"+w.readErrors}:{state:"clear"},
  correction:f?{state:"active",key:f.category+":"+f.at}:{state:"expired"},
  tasks:o?o.tasks?{state:"active",key:oh}:{state:"clear"}:{state:"unknown"},
  desktop:b.state==="stale"?{state:"active",key:"heartbeat:"+b.at}:b.state==="connected"?{state:"clear"}:{state:"unknown"}
 };
}
function restore(old,now){
 const metrics=Object.fromEntries(["cycles","reviews","inconclusive","resolved","blocked","quiet","deferred","backgroundCompleted","backgroundUnavailable","backgroundUnchanged"].map(k=>[k,count(old?.metrics?.[k])]));
 const goals={};
 for(const id of IDS){
  const g=old?.goals?.[id];
  if(g&&STATUSES.includes(g.status)&&signature(g.key)&&fresh(g.since,now,30*DAY)&&time(g.changedAt)&&g.changedAt>=g.since&&g.changedAt<=now){
   goals[id]={id,status:g.status,key:g.key,since:g.since,changedAt:g.changedAt,lastReview:fresh(g.lastReview,now,30*DAY)?g.lastReview:null};
  }
 }
 const receipts=(Array.isArray(old?.receipts)?old.receipts:[]).slice(-16).filter(r=>known(r?.goal)&&fresh(r.at,now,7*DAY)&&signature(r.key)&&["verified-review","inconclusive"].includes(r.outcome)).map(r=>({goal:r.goal,at:r.at,key:r.key,outcome:r.outcome,action:SPECS[r.goal].action,detail:validCount(r.detail)?count(r.detail):null}));
 const outcome=old?.lastBackground;
 const lastBackground=outcome&&["research","reflection"].includes(outcome.kind)&&["completed","unavailable","unchanged"].includes(outcome.status)&&fresh(outcome.at,now,7*DAY)?{kind:outcome.kind,status:outcome.status,at:outcome.at}:null;
 return {version:1,at:now,goals,receipts,metrics,lastBackground,lastReview:fresh(old?.lastReview,now,DAY)?old.lastReview:null,selected:null,world:null};
}
function reconcile(s,conditions,now){
 for(const id of IDS){
  const c=conditions[id],g=s.goals[id];
  if(c.state==="active"){
   if(!g||g.key!==c.key||["resolved","expired"].includes(g.status)){
    s.goals[id]={id,status:"pending",key:c.key,since:now,changedAt:now,lastReview:null};
   }else if(g.status==="blocked"&&(g.lastReview===null||now-g.lastReview>=5*MIN)){
    g.status="pending";g.changedAt=now;
   }
   continue;
  }
  if(!g)continue;
  const next=c.state==="clear"?"resolved":c.state==="expired"?"expired":"blocked";
  if(g.status!==next){
   if(next==="resolved")inc(s.metrics,"resolved");
   if(next==="blocked")inc(s.metrics,"blocked");
   g.status=next;g.changedAt=now;
  }
 }
}
// Scope is internal computation only. Verify the result against the same
// observed inputs before issuing a receipt; never claim external verification.
function executeReview(id,w,plan){
 switch(id){
 case "diagnostic":return w.diagnostic.state==="review-required"&&validCount(w.diagnostic.failed)?{detail:w.diagnostic.failed}:null;
 case "conflict":return w.organizer?.conflicts>0&&Array.isArray(plan?.conflicts)&&plan.conflicts.length===w.organizer.conflicts?{detail:plan.conflicts.length}:null;
 case "tasks":return w.organizer?.tasks>0&&Array.isArray(plan?.tasks)&&plan.tasks.length===w.organizer.tasks?{detail:plan.tasks.length}:null;
 case "source":return w.readErrors>0?{detail:w.readErrors}:null;
 case "desktop":return w.desktop.state==="stale"&&time(w.desktop.at)?{detail:null}:null;
 case "correction":return CORRECTIONS.includes(w.feedback?.category)?{detail:null}:null;
 default:return null;
 }
}
function priority(id,workspace,anticipation,now){
 const p=anticipation?.prepared;
 const anticipated=p&&time(p.expiresAt)&&p.expiresAt>now&&((id==="tasks"&&p.domain==="organizer")||(id==="diagnostic"&&p.domain==="system")||(id==="desktop"&&p.domain==="desktop"));
 // Coordination only, bounded within severity bands. Never overrule known issues.
 return SPECS[id].priority+(id===workspace?.selected?2:0)+(anticipated?3:0);
}
export function advanceContinuousCore(previous,{world,hashes,plan,readErrors,workspace,anticipation,now}){
 if(!time(now))throw TypeError("Invalid core timestamp");
 if(previous?.at>now)return previous;
 const s=restore(previous,now);s.world=worldModel(world,readErrors,workspace,now);inc(s.metrics,"cycles");
 const c=conditions(s.world,hashes);reconcile(s,c,now);
 const queue=IDS.filter(id=>s.goals[id]?.status==="pending").sort((a,b)=>priority(b,workspace,anticipation,now)-priority(a,workspace,anticipation,now));
 if(!queue.length){inc(s.metrics,"quiet");return s;}
 // One internal review per minute, including unsuccessful attempts; no
 // speculative or repeated external actions. Existing runtime owns dedupe.
 if(s.lastReview!==null&&now-s.lastReview<COOLDOWN){inc(s.metrics,"deferred");return s;}
 const id=queue[0],g=s.goals[id];s.selected=id;
 const result=executeReview(id,s.world,plan);
 const verified=!!result&&c[id].state==="active"&&c[id].key===g.key;
 const receipt={goal:id,at:now,key:g.key,outcome:verified?"verified-review":"inconclusive",action:SPECS[id].action,detail:verified?result.detail:null};
 s.receipts=[...s.receipts,receipt].slice(-16);s.lastReview=now;g.lastReview=now;g.changedAt=now;
 g.status=verified?"reviewed":"blocked";
 inc(s.metrics,verified?"reviews":"inconclusive");
 return s;
}
// Only invoked by the existing lease-verified server completion path.
export function recordContinuousOutcome(s,{kind,status,now}){
 if(!s||!time(now)||now<s.at||!["research","reflection"].includes(kind)||!["completed","unavailable","unchanged"].includes(status))return s;
 const metrics={...s.metrics};
 inc(metrics,status==="completed"?"backgroundCompleted":status==="unchanged"?"backgroundUnchanged":"backgroundUnavailable");
 return {...s,metrics,lastBackground:{kind,status,at:now}};
}
export function continuousCoreView(s,now){
 if(s?.version!==1||!fresh(s.at,now,FRESH))return null;
 const goals=IDS.filter(id=>s.goals?.[id]).map(id=>{
  const g=s.goals[id],status=id==="diagnostic"&&g.status!=="resolved"&&!fresh(s.world?.diagnostic?.at,now,HOUR)?"blocked":id==="correction"&&g.status!=="resolved"&&!fresh(s.world?.feedback?.at,now,FRESH)?"expired":g.status;
  return {id,label:SPECS[id].label,status,priority:SPECS[id].priority,since:g.since,lastReview:g.lastReview,requiresApprovalForChanges:true};
 });
 const last=s.receipts?.at(-1);
 return {version:1,at:s.at,world:s.world,goals,selected:known(s.selected)?s.selected:null,metrics:{...s.metrics},lastBackground:s.lastBackground,lastReview:last?{goal:last.goal,at:last.at,outcome:last.outcome,action:last.action,detail:last.detail}:null,consciousnessClaim:false};
}
export function continuousCoreContext(v,now){
 if(!fresh(v?.at,now,FRESH))return "";
 const active=(v.goals||[]).filter(g=>known(g.id)&&["pending","reviewed","blocked"].includes(g.status)).slice(0,3).map(g=>({goal:g.id,status:g.status}));
 if(!active.length)return "";
 return "\nCurrent internal review goals (recorded evidence only): "+JSON.stringify(active)+". A reviewed goal is not a resolved issue; changes require separate owner authorization.";
}
export function describeContinuousCore(v,mode,now){
 if(!fresh(v?.at,now,FRESH))return "I have no current continuous cognitive snapshot, sir.";
 const active=(v.goals||[]).filter(g=>known(g.id)&&["pending","reviewed","blocked"].includes(g.status));
 if(mode==="goals")return active.length?"My recorded priorities, sir: "+active.map(g=>SPECS[g.id].label+" ("+g.status+")").join("; ")+". Reviewed means assessed, not fixed.":"No active evidence-based review goal, sir.";
 if(mode==="core-review"){
  const r=v.lastReview;
  if(!r||!known(r.goal))return "No internal review receipt has been recorded yet, sir.";
  return "My latest internal review of "+SPECS[r.goal].label+" "+(r.outcome==="verified-review"?"was consistent with the recorded inputs":"was inconclusive")+(validCount(r.detail)?" ("+r.detail+" recorded items)":"")+". I made no external change, sir.";
 }
 const w=v.world,m=v.metrics;
 return "I've recorded "+count(m?.cycles)+" event-driven reviews of context, sir, and "+count(m?.reviews)+" internally checked review receipts. "+count(m?.inconclusive)+" attempts were inconclusive; "+count(m?.resolved)+" goals had later clearing evidence. "+active.length+" active goals. "+count(m?.backgroundCompleted)+" existing background jobs reported completion. Engineering: "+(w?.diagnostic?.state||"unknown")+"; Batcomputer: "+(w?.desktop?.state||"unknown")+". These are recorded snapshots, not continuous observation or evidence of consciousness.";
}
