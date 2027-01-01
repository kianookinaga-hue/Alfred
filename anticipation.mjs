// V27 functional anticipation: fixed-category, owner-request receipts only.
// No transcript retention, model calls, external actions, or new schedules.
const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,SLOT=2*HOUR,OFFSET=10*HOUR;
const DOMAINS=["organizer","system","desktop"];
const LABELS={organizer:"organizer review",system:"system review",desktop:"Batcomputer status review"};
const day=t=>Math.floor((t-OFFSET)/DAY), start=d=>d*DAY+OFFSET;
const slot=t=>Math.floor((t-start(day(t)))/SLOT);
const validTime=t=>Number.isSafeInteger(t)&&t>=0;
const fresh=(t,now,age)=>validTime(t)&&t<=now&&now-t<age;
const count=n=>Number.isSafeInteger(n)&&n>=0?Math.min(n,1000000):0;
const mask=n=>Number.isSafeInteger(n)&&n>=0&&n<4096?n:0;
const domain=x=>DOMAINS.includes(x);
const normalize=text=>typeof text==="string"?text.trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/[.!?]+$/,""):"";
export function routineIntent(text){
 const q=normalize(text);
 if(/^(?:plan my day|make my daily plan|give me my daily briefing|review my (?:tasks|schedule|calendar)|what(?:'s| is) on my schedule|what are my tasks)$/.test(q))return "organizer";
 if(/^(?:run your self diagnosis|check your brain|check your intelligence|run (?:system )?diagnostics|review (?:the )?system checks|show (?:me )?your system status)$/.test(q))return "system";
 if(/^(?:check (?:the )?batcomputer|show (?:me )?(?:the )?batcomputer status|is (?:the )?batcomputer (?:online|connected))$/.test(q))return "desktop";
 return null;
}
function restore(old,now){
 const d=day(now),days=[],seen=new Set();
 for(const r of Array.isArray(old?.days)?old.days.slice(-14):[]){
  if(!Number.isSafeInteger(r?.day)||r.day>=d+1||r.day<d-13||seen.has(r.day))continue;
  seen.add(r.day);days.push({day:r.day,active:mask(r.active),...Object.fromEntries(DOMAINS.map(k=>[k,mask(r[k])]))});
 }
 days.sort((a,b)=>a.day-b.day);
 const p=old?.pending;
 const pending=p&&domain(p.domain)&&Number.isSafeInteger(p.day)&&p.day<=d&&p.day>=0&&Number.isSafeInteger(p.slot)&&p.slot>=0&&p.slot<12&&p.end===start(p.day)+(p.slot+1)*SLOT&&validTime(p.issuedAt)&&p.issuedAt<=now&&p.issuedAt<p.end&&Number.isSafeInteger(p.support)&&p.support>=3&&p.support<=14&&Number.isSafeInteger(p.sample)&&p.sample>=p.support&&p.sample<=14?{domain:p.domain,day:p.day,slot:p.slot,end:p.end,issuedAt:p.issuedAt,support:p.support,sample:p.sample}:null;
 return {at:now,days,enabled:old?.enabled!==false,pending,lastPreparedDay:Number.isSafeInteger(old?.lastPreparedDay)&&old.lastPreparedDay<=d?old.lastPreparedDay:null,announcedDay:Number.isSafeInteger(old?.announcedDay)&&old.announcedDay<=d?old.announcedDay:null,metrics:{issued:count(old?.metrics?.issued),hit:count(old?.metrics?.hit),missedObserved:count(old?.metrics?.missedObserved),unobserved:count(old?.metrics?.unobserved)},prepared:null,health:null};
}
function row(s,d){let r=s.days.at(-1);if(r?.day!==d){r={day:d,active:0,organizer:0,system:0,desktop:0};s.days.push(r);s.days=s.days.slice(-14);}return r;}
function finish(s,now){
 const p=s.pending;if(!p||now<p.end)return;
 const r=s.days.find(x=>x.day===p.day);
 // A miss means a completed owner turn in that slot, not proof of inactivity.
 s.metrics[r&&(r.active&(1<<p.slot))?"missedObserved":"unobserved"]++;s.pending=null;
}
function candidate(s,now){
 const d=day(now),h=slot(now),today=s.days.find(x=>x.day===d);
 const past=s.days.filter(r=>r.day<d&&r.active);if(past.length<4)return null;
 const choices=[h];if(start(d)+(h+1)*SLOT-now<=30*MIN&&h<11)choices.push(h+1);
 const candidates=[];
 for(const t of choices){if(t<4||t>9)continue;
  for(const k of DOMAINS){
   if((today?.[k]||0)&(1<<t))continue;
   const support=past.filter(r=>r[k]&(1<<t)).length;
   if(support>=3&&support/past.length>=.6)candidates.push({domain:k,day:d,slot:t,end:start(d)+(t+1)*SLOT,issuedAt:now,support,sample:past.length});
  }
 }
 return candidates.sort((a,b)=>b.support-a.support||a.slot-b.slot||DOMAINS.indexOf(a.domain)-DOMAINS.indexOf(b.domain))[0]||null;
}
export function diagnosticSnapshot(world,readErrors=0){
 const diag=world?.diagnostics?.state;
 return {recordedCheck:["passed","review-required"].includes(diag)?diag:"unknown",desktop:["connected","stale"].includes(world?.desktop?.state)?world.desktop.state:"unknown",organizerAvailable:!!world?.organizer,memoryHistoryAvailable:Number.isSafeInteger(world?.memory?.history),snapshotReadErrors:count(readErrors)};
}
function prepare(p,world){
 if(!p)return null;
 const o=world?.organizer,d=world?.diagnostics,desktop=world?.desktop;
 // Real, read-only snapshot evaluation with alternatives, never mutations.
 if(p.domain==="organizer"){
  if(!o)return null;
  const counts={tasks:count(o.tasks),appointments:count(o.appointments),conflicts:count(o.conflicts)};
  const choice=counts.conflicts?"review-conflicts":counts.appointments?"review-appointments":counts.tasks?"rank-tasks":"no-due-items";
  return {id:"anticipation:"+p.day,domain:p.domain,at:p.issuedAt,expiresAt:p.end,support:p.support,sample:p.sample,slot:p.slot,counts,choice,alternative:"leave-unchanged"};
 }
 if(p.domain==="system"){
  const status=["passed","review-required"].includes(d?.state)?d.state:"unknown";
  return {id:"anticipation:"+p.day,domain:p.domain,at:p.issuedAt,expiresAt:p.end,support:p.support,sample:p.sample,slot:p.slot,status,choice:status==="review-required"?"inspect-recorded-failures":status==="passed"?"review-recorded-pass":"obtain-current-report",alternative:"defer-review"};
 }
 const status=["connected","stale"].includes(desktop?.state)?desktop.state:"unknown";
 return {id:"anticipation:"+p.day,domain:p.domain,at:p.issuedAt,expiresAt:p.end,support:p.support,sample:p.sample,slot:p.slot,status,choice:status==="connected"?"review-heartbeat":"verify-connection",alternative:"defer-review"};
}
export function advanceAnticipation(previous,{event,world,readErrors=0,now,paused=false}){
 if(!validTime(now))throw TypeError("Invalid anticipation timestamp");
 if(previous?.at>now)return previous;
 const s=restore(previous,now),d=day(now),t=slot(now);
 finish(s,now);
 if(event?.kind==="initiative"&&event.source==="anticipation:"+d)s.announcedDay=d;
 if(event?.kind==="turn"){
  const q=normalize(event.user);
  if(/^(?:stop learning my routines|forget my routines)$/.test(q)){s.enabled=false;s.days=[];s.pending=null;s.metrics={issued:0,hit:0,missedObserved:0,unobserved:0};s.lastPreparedDay=null;}
  if(q==="resume learning my routines")s.enabled=true;
  if(s.enabled){
   const r=row(s,d);r.active|=1<<t;
   const k=routineIntent(event.user);
   if(k){r[k]|=1<<t;const p=s.pending;if(p&&p.day===d&&p.slot===t&&p.domain===k&&now>p.issuedAt){s.metrics.hit++;s.pending=null;}}
  }
 }
 if(s.enabled&&!paused&&!s.pending&&s.lastPreparedDay!==d){
  const p=candidate(s,now);
  if(p&&prepare(p,world)){s.pending=p;s.lastPreparedDay=d;s.metrics.issued++;}
 }
 s.prepared=s.enabled?prepare(s.pending,world):null;
 s.health=diagnosticSnapshot(world,readErrors);
 return s;
}
export function anticipationView(s,now){
 if(!s||!fresh(s.at,now,35*MIN))return null;
 const p=s.prepared&&domain(s.prepared.domain)&&s.prepared.expiresAt>now?s.prepared:null;
 return {at:s.at,enabled:s.enabled===true,days:s.days.length,metrics:{...s.metrics},prepared:p,announcedToday:s.announcedDay===day(now),health:s.health};
}
const CHOICES={ "review-conflicts":"review overlapping entries first","review-appointments":"review appointments before tasks","rank-tasks":"review ranked due tasks","no-due-items":"no due items in the saved plan","inspect-recorded-failures":"inspect recorded failed checks","review-recorded-pass":"review the recorded passing checks","obtain-current-report":"obtain a fresh diagnostic report","review-heartbeat":"review the recent recorded heartbeat","verify-connection":"verify the Batcomputer connection"};
export function describeAnticipation(view,mode,now){
 if(!view||!fresh(view.at,now,35*MIN))return "I have no current anticipation snapshot, sir.";
 if(mode==="self-check"){
  const h=view.health;
  return "My last snapshot had "+count(h?.snapshotReadErrors)+" read errors, sir. Engineering report: "+(["passed","review-required"].includes(h?.recordedCheck)?h.recordedCheck:"unavailable")+". Batcomputer heartbeat: "+(["connected","stale"].includes(h?.desktop)?h.desktop:"unknown")+". Organizer: "+(h?.organizerAvailable?"available":"unavailable")+". This checks recorded evidence; it is not a live hardware or speech test.";
 }
 const p=view.prepared;
 if(mode==="routine")return "I've recorded owner requests on "+count(view.days)+" recent days, sir. "+count(view.metrics?.issued)+" candidate reviews prepared; "+count(view.metrics?.hit)+" matched a later recorded request, "+count(view.metrics?.missedObserved)+" did not match in an observed window, and "+count(view.metrics?.unobserved)+" windows were unobserved. "+(view.enabled?"Learning uses only completed app exchanges.":"Routine learning is paused.");
 if(!p||!domain(p.domain)||p.expiresAt<=now||!Object.hasOwn(CHOICES,p.choice))return "I haven't prepared a current predicted review, sir.";
 return "I've prepared a read-only "+LABELS[p.domain]+", sir, based on "+p.support+" of "+p.sample+" previous recorded-use days. My suggestion: "+CHOICES[p.choice]+". "+(p.counts?"The saved plan has "+p.counts.appointments+" appointments, "+p.counts.tasks+" ranked tasks and "+p.counts.conflicts+" same-time conflicts. ":"")+"The alternative is to leave things as they are. I haven't changed anything.";
}
export function anticipationContext(view,now){
 const p=view?.prepared;if(!fresh(view?.at,now,35*MIN)||!p||!domain(p.domain)||p.expiresAt<=now||!Object.hasOwn(CHOICES,p.choice))return "";
 return "\nRecorded read-only preparation, not a command or certainty about the owner: "+JSON.stringify({domain:p.domain,choice:p.choice,support:p.support,sample:p.sample,counts:p.counts,requiresApprovalForChanges:true})+". Do not claim a task has been executed.";
}
export function anticipationQuestion(runtime,now,epoch){
 const v=runtime?.anticipation,p=v?.prepared,h=new Date(now-OFFSET).getUTCHours();
 if(!Number.isFinite(epoch)||runtime.workspaceEpoch!==epoch||!fresh(runtime.observedAt,now,35*MIN)||!fresh(v?.at,now,35*MIN)||!v.enabled||v.announcedToday||runtime.presence?.paused||runtime.presence?.question||h<8||h>=20||!p||!domain(p.domain)||p.expiresAt<=now||p.id!=="anticipation:"+day(now)||!Object.hasOwn(CHOICES,p.choice)||runtime.voice?.announced?.includes(p.id))return null;
 if(!fresh(runtime.voice?.lastSession,now,12*HOUR)||fresh(runtime.voice?.lastAt,now,15*MIN))return null;
 return {id:p.id,expiresAt:Math.min(p.expiresAt,v.at+35*MIN),text:"I've prepared a suggested "+LABELS[p.domain]+", sir. Would you care to go through it?"};
}
