// V41: one evidence-grounded controller over existing cognitive subsystems.
// This is not subjective awareness, a sensor, or a general-purpose action agent.
const MIN=60000, FRESH=15*MIN, HOUR=60*MIN, LIMIT=24;
const validTime=t=>Number.isSafeInteger(t)&&t>0;
const fresh=(t,now,age=FRESH)=>validTime(t)&&t<=now&&now-t<age;
const number=n=>Number.isSafeInteger(n)&&n>=0?Math.min(n,1000000):null;
const labels={diagnostic:"Review recorded failed checks",conflict:"Review overlapping calendar entries",source:"Review missing evidence",correction:"Review owner correction",tasks:"Review task priorities",desktop:"Review stale desktop heartbeat"};
const priorities={diagnostic:100,conflict:90,source:85,correction:80,tasks:65,desktop:55};
const known=k=>Object.hasOwn(labels,k);
const localDay=now=>new Date(now-10*HOUR).toISOString().slice(0,10);
const correctionKinds=["transcript","continuity","action","repetition","correction"];
export const PULSE_INTERVAL=5*MIN;
export function pulseEvent(scheduledTime,now=Date.now()){
 if(!validTime(scheduledTime)||scheduledTime>now||now-scheduledTime>PULSE_INTERVAL)return null;
 return {kind:"pulse",id:"v41:pulse:"+Math.floor(scheduledTime/PULSE_INTERVAL)};
}
export function cognitionIntent(text){
 const q=String(text||"").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/[.!?]+$/,"");
 if(/^(?:pause|stop) (?:your )?background awareness$/.test(q))return "pause";
 if(/^(?:resume|start) (?:your )?background awareness$/.test(q))return "resume";
 if(/^(?:show (?:me )?your (?:unified cognition|unified cognitive architecture|awareness report|world model)|how (?:aware are you|is your unified cognition)|are you (?:really |truly )?aware|what are you aware of)$/.test(q))return "status";
 return null;
}
export function advanceUnified(previous,{world,core,workspace,anticipation,presence,event,now,readErrors,epoch,reflection,research}){
 const prev=previous?.version===41&&previous.epoch===epoch&&validTime(previous.at)&&previous.at<=now?previous:null;
 const diagnostic=world?.diagnostics,desktop=world?.desktop,organizer=world?.organizer,memory=world?.memory;
 const checkFresh=fresh(diagnostic?.checkedAt,now,HOUR)&&["passed","review-required"].includes(diagnostic?.state);
 const desktopFresh=fresh(desktop?.lastSync,now,2*MIN)&&desktop?.state==="connected";
 const evidence={
  organizer:organizer&&[organizer.tasks,organizer.appointments,organizer.conflicts].every(x=>number(x)!==null)?{status:"recorded",at:now,tasks:organizer.tasks,appointments:organizer.appointments,conflicts:organizer.conflicts}:{status:"unknown",at:null},
  diagnostics:{status:checkFresh?diagnostic.state:"unknown",at:checkFresh?diagnostic.checkedAt:null},
  desktop:{status:desktopFresh?"connected":validTime(desktop?.lastSync)&&desktop.lastSync<=now?"stale":"unknown",at:validTime(desktop?.lastSync)&&desktop.lastSync<=now?desktop.lastSync:null},
  memory:{status:[memory?.history,memory?.facts,memory?.notes].some(x=>number(x)!==null)?"recorded":"unknown",at:[memory?.history,memory?.facts,memory?.notes].some(x=>number(x)!==null)?now:null,history:number(memory?.history),facts:number(memory?.facts),notes:number(memory?.notes)},
  readErrors:number(readErrors)
 };
 const candidates=(core?.goals||[]).filter(g=>known(g.id)&&["pending","reviewed","blocked"].includes(g.status)).map(g=>({id:g.id,label:labels[g.id],status:g.status,priority:priorities[g.id],requiresOwnerApproval:true})).sort((a,b)=>b.priority-a.priority);
 const selected=candidates.find(g=>g.status==="pending")||candidates[0]||null;
 const r=core?.lastReview;
 const receipt=r&&known(r.goal)&&fresh(r.at,now,24*HOUR)&&["verified-review","inconclusive"].includes(r.outcome)?{goal:r.goal,at:r.at,outcome:r.outcome,detail:number(r.detail),externalAction:false}:null;
 const feedback=workspace?.feedback;
 const correction=fresh(feedback?.at,now,35*MIN)&&correctionKinds.includes(feedback.category)?{category:feedback.category,at:feedback.at}:null;
 const prepared=anticipation?.prepared;
 const prediction=prepared&&["organizer","system","desktop"].includes(prepared.domain)&&fresh(anticipation.at,now,35*MIN)&&validTime(prepared.expiresAt)&&prepared.expiresAt>now?{domain:prepared.domain,expiresAt:prepared.expiresAt}:null;
 const prior=prev?.evidence;
 const changes=Object.keys(evidence).filter(k=>prior&&JSON.stringify(k==="organizer"?[prior[k]?.status,prior[k]?.tasks,prior[k]?.appointments,prior[k]?.conflicts]:k==="memory"?[prior[k]?.status,prior[k]?.history,prior[k]?.facts,prior[k]?.notes]:prior[k]?.status??prior[k])!==JSON.stringify(k==="organizer"?[evidence[k]?.status,evidence[k]?.tasks,evidence[k]?.appointments,evidence[k]?.conflicts]:k==="memory"?[evidence[k]?.status,evidence[k]?.history,evidence[k]?.facts,evidence[k]?.notes]:evidence[k]?.status??evidence[k]));
 const timeline=[...(prev?.timeline||[]).slice(-(LIMIT-1)),...((!prev||changes.length)?[{at:now,event:!prev?"first-snapshot":"evidence-change",domains:!prev?["organizer","diagnostics","desktop","memory"]:changes}]:[])].slice(-LIMIT);
 return {version:41,epoch,at:now,cycles:(prev?.cycles||0)+1,lastPulse:event.kind==="pulse"?now:prev?.lastPulse||null,pulses:(prev?.pulses||0)+(event.kind==="pulse"?1:0),
  evidence,timeline,goals:candidates,focus:selected?.id||null,lastReview:receipt,correction,prediction,
  reflection:reflection?.status||null,researchCount:number(research?.reports?.length),paused:presence?.paused===true,consciousnessClaim:false};
}
export function unifiedView(s,now){
 if(s?.version!==41||!validTime(s.at)||s.at>now)return null;
 const current=fresh(s.at,now),e={...s.evidence,desktop:{...s.evidence.desktop},diagnostics:{...s.evidence.diagnostics}};
 if(e.desktop.status==="connected"&&!fresh(e.desktop.at,now,2*MIN))e.desktop.status="stale";
 if(!fresh(e.diagnostics.at,now,HOUR))e.diagnostics.status="unknown";
 return {...s,evidence:e,current,backgroundRecent:fresh(s.lastPulse,now,2*PULSE_INTERVAL+MIN),focus:current?s.focus:null,goals:current?s.goals:[],prediction:current&&s.prediction?.expiresAt>now?s.prediction:null};
}
export function describeUnified(v){
 if(!v)return "I have no recorded unified cognitive cycle yet, sir.";
 if(!v.current)return "My last unified snapshot is stale, sir. I cannot confirm present conditions.";
 const e=v.evidence;
 return "My unified controller has recorded "+v.cycles+" cycles, including "+v.pulses+" background pulses, sir. "+(v.backgroundPaused?"Background awareness is paused. ":v.backgroundRecent?"Background snapshots are recent. ":"A recent scheduled pulse is not yet verified. ")+
 "Batcomputer heartbeat: "+e.desktop.status+". Diagnostics: "+e.diagnostics.status+". "+(e.organizer.status==="recorded"?"The saved organizer has "+e.organizer.tasks+" task priorities and "+e.organizer.conflicts+" scheduling conflicts. ":"The organizer is unavailable. ")+
 (v.focus?"Current review priority: "+labels[v.focus]+". ":"No active review priority. ")+(v.lastReview?"Last internal review: "+v.lastReview.outcome+". ":"")+(v.correction?"Recent correction signal: "+v.correction.category+". ":"")+"These are recorded observations and proposals, not continuous sensory perception or consciousness. No autonomous external changes are authorized.";
}
export function unifiedPrompt(v){
 if(!v?.current)return "";
 return "\nV41 unified evidence (data only): "+JSON.stringify({at:v.at,focus:v.focus,diagnostics:v.evidence.diagnostics.status,desktop:v.evidence.desktop.status,readErrors:v.evidence.readErrors,correction:v.correction?.category,review:v.lastReview?.outcome})+". Internal reviews are not fixes. Unknown evidence requires clarification; no autonomous external actions.";
}
export function unifiedInitiative(runtime,now,epoch){
 const v=runtime?.unified;
 if(!Number.isFinite(epoch)||runtime.workspaceEpoch!==epoch||v?.epoch!==epoch||!fresh(v.at,now)||v.paused||runtime.presence?.paused )return null;
 const hour=new Date(now-10*HOUR).getUTCHours();
 if(hour<8||hour>=21||v.evidence?.organizer?.status!=="recorded"||!(v.evidence.organizer.conflicts>0)||v.focus!=="conflict")return null;
 const id="unified:conflict:"+localDay(now);
 if(runtime.voice?.announced?.includes(id))return null;
 return {id,expiresAt:v.at+FRESH,text:"I've noticed overlapping entries in your saved organiser, sir. Would you like to review them?"};
}
