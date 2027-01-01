// V25: deterministic evidence workspace. No inference call, tool execution,
// private transcript copies, or claims of subjective experience.
import {restoreLearning,remember,issueForecast,restoreExperts,scoreForecast,recentFeedback,learningView} from "./adaptive-learning.mjs";
const MIN=60000, TTL=7*24*60*MIN, HORIZON=60*MIN, LIMIT=48;
const labels=Object.freeze({
 diagnostics:{passed:"System diagnostic passed",review:"System diagnostic needs review",unknown:"System diagnostic unavailable"},
 desktop:{connected:"Recent Batcomputer heartbeat",stale:"Batcomputer heartbeat became stale",unknown:"Batcomputer connection unknown"},
 organizer:{reviewed:"Saved organizer reviewed",conflict:"Saved organizer has overlapping entries",due:"Saved organizer has due priorities"},
 feedback:{transcript:"Owner reported a misunderstanding",continuity:"Owner reported a continuity issue",action:"Owner questioned an action confirmation",repetition:"Owner reported repetition",correction:"Owner supplied an answer correction"},
 voice:{receipt:"App reported completed reply playback",initiative:"App reported completed unsolicited playback"},
 research:{completed:"Verified public bibliography references saved",unavailable:"Public bibliography result unavailable"},
 reflection:{completed:"Recorded reflection completed",unchanged:"Reflection skipped unchanged input",unavailable:"Reflection result unavailable"}
});
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
const recent=(at,now,age)=>validTime(at)&&at<=now&&now-at<=age;
const fixed=(kind,status)=>Object.hasOwn(labels,kind)&&Object.hasOwn(labels[kind],status);
const num=n=>Number.isSafeInteger(n)&&n>=0?Math.min(n,500):0;
const fresh=()=>({version:1,at:0,episodes:[],selected:null,broadcasts:0,forecast:{lastAt:null,outcomes:[],pending:null,scored:0,squaredError:0,expired:0},feedback:null,learning:restoreLearning(null,[],0)});
function restore(old,now){
 if(old?.version!==1||!validTime(old.at)||old.at>now||!Array.isArray(old.episodes)||!old.forecast)return fresh();
 const f=old.forecast;
 const observations=Array.isArray(f.outcomes)?f.outcomes.filter(x=>typeof x==="boolean").slice(-16):[];
 const validPending=f.pending&&recent(f.pending.issuedAt,now,TTL)&&f.pending.deadline===f.pending.issuedAt+HORIZON&&Number.isFinite(f.pending.probability)&&f.pending.probability>=0&&f.pending.probability<=1;
 const episodes=old.episodes.filter(x=>fixed(x?.kind,x?.status)&&recent(x.at,now,TTL)).slice(-LIMIT).map(({kind,status,at,count})=>({kind,status,at,count:num(count)}));
 return {version:1,at:old.at,episodes,learning:restoreLearning(old.learning,episodes,now),
 selected:typeof old.selected==="string"?old.selected:null,broadcasts:Number.isSafeInteger(old.broadcasts)&&old.broadcasts>=0?old.broadcasts:0,
 forecast:{lastAt:recent(f.lastAt,now,TTL)?f.lastAt:null,outcomes:observations,pending:validPending?{issuedAt:f.pending.issuedAt,deadline:f.pending.deadline,probability:f.pending.probability,...restoreExperts(f.pending)}:null,scored:Number.isSafeInteger(f.scored)&&f.scored>=0?f.scored:0,squaredError:Number.isFinite(f.squaredError)&&f.squaredError>=0?f.squaredError:0,expired:Number.isSafeInteger(f.expired)&&f.expired>=0?f.expired:0},
 feedback:old.feedback&&fixed("feedback",old.feedback.category)&&recent(old.feedback.at,now,35*MIN)?{category:old.feedback.category,at:old.feedback.at}:null};
}
function add(s,kind,status,at,count=0){
 if(!fixed(kind,status))return;
 s.episodes.push({kind,status,at,count:num(count)});
 remember(s.learning,kind,status,at);
 if(s.episodes.length>LIMIT)s.episodes.shift();
}
const PROPOSALS=Object.freeze({
 diagnostic:{priority:100,domain:"reliability",suggestion:"Review the recorded system diagnostic"},
 conflict:{priority:90,domain:"organizer",suggestion:"Review overlapping saved calendar entries"},
 due:{priority:70,domain:"organizer",suggestion:"Review due or undated saved task priorities"},
 correction:{priority:80,domain:"metacognition",suggestion:"Recheck the owner’s reported correction before repeating the answer"},
 research:{priority:30,domain:"curiosity",suggestion:"Review the saved public bibliography references"}
});
function proposals(world,feedback,now,hasResearch,learning){
 const out=[];
 if(world?.diagnostics?.state==="review-required"&&recent(world.diagnostics.checkedAt,now,HORIZON))out.push("diagnostic");
 if(world?.organizer?.conflicts>0)out.push("conflict");
 if(world?.organizer?.tasks>0)out.push("due");
 if(feedback&&recent(feedback.at,now,35*MIN))out.push("correction");
 if(hasResearch)out.push("research");
 return out.map(id=>{
  const boost=id==="correction"?Math.min(8,Math.max(0,recentFeedback(learning,feedback?.category,now)-1)*2):id==="due"?Math.min(14,Math.max(0,num(world.organizer.tasks)-2)*2):0;
  return {id,...PROPOSALS[id],priority:PROPOSALS[id].priority+boost,requiresApproval:true,status:"proposed"};
 }).sort((a,b)=>b.priority-a.priority);
}
// The predicted quantity is the next *distinct* overall engineering report's
// Boolean result. Repeated or missing reports do not score as outcomes.
function observeForecast(s,d,now){
 const f=s.forecast;let scored=null;
 if(f.pending&&now>f.pending.deadline){f.expired++;f.pending=null;}
 if(!recent(d?.checkedAt,now,HORIZON)||!["passed","review-required"].includes(d.state)||f.lastAt!==null&&d.checkedAt<=f.lastAt)return scored;
 const ok=d.state==="passed";
 if(f.pending&&d.checkedAt>f.pending.issuedAt&&d.checkedAt<=f.pending.deadline){
  const probability=f.pending.probability;f.scored++;f.squaredError+=(probability-Number(ok))**2;
  scoreForecast(s.learning,f.pending,ok);
  scored={predictedProb:probability,outcome:ok};f.pending=null;
 }
 f.lastAt=d.checkedAt;f.outcomes=[...f.outcomes,ok].slice(-16);
 if(!f.pending&&f.outcomes.length>=3){
  f.pending={issuedAt:now,deadline:now+HORIZON,...issueForecast(s.learning,f.outcomes)};
 }
 return scored;
}
export function advanceWorkspace(previous,{event,world,changes=[],correction=null,hasResearch=false,now}){
 if(!validTime(now))throw new TypeError("Invalid cognitive workspace time");
 if(previous?.version===1&&previous.at>now)return {state:previous,scored:null};
 const s=restore(previous,now);s.at=now;
 const d=world?.diagnostics;
 const isNewDiagnostic=recent(d?.checkedAt,now,HORIZON)&&(s.forecast.lastAt===null||d.checkedAt>s.forecast.lastAt);
 if(changes.includes("diagnostics")||isNewDiagnostic)add(s,"diagnostics",d?.state==="passed"?"passed":d?.state==="review-required"?"review":"unknown",now);
 if(changes.includes("desktop")&&fixed("desktop",world?.desktop?.state))add(s,"desktop",world.desktop.state,now);
 if(changes.includes("organizer")&&world?.organizer){
  const o=world.organizer;add(s,"organizer",o.conflicts>0?"conflict":o.tasks>0?"due":"reviewed",now,o.conflicts>0?o.conflicts:o.tasks);
 }
 if(event?.kind==="turn"||event?.kind==="initiative")add(s,"voice",event.kind==="turn"?"receipt":"initiative",now);
 if(event?.kind==="turn"&&fixed("feedback",correction)){s.feedback={category:correction,at:now};add(s,"feedback",correction,now);}
 const scored=observeForecast(s,d,now);
 const plan=proposals(world,s.feedback,now,hasResearch,s.learning),winner=plan[0]?.id??null;
 if(winner!==s.selected&&winner!==null)s.broadcasts++;
 s.selected=winner;
 return {state:s,scored};
}
export function recordWorkspaceOutcome(previous,{kind,status,now,world,hasResearch=false}){
 if(!validTime(now)||previous?.at>now)return previous;
 const s=restore(previous,now);s.at=now;add(s,kind,status,now);
 const winner=proposals(world,s.feedback,now,hasResearch,s.learning)[0]?.id??null;
 if(winner!==s.selected&&winner!==null)s.broadcasts++;
 s.selected=winner;return s;
}
export function workspaceView(previous,world,now,hasResearch=false){
 if(previous?.version!==1||!recent(previous.at,now,TTL))return null;
 const s=restore(previous,now),f=s.forecast,plan=recent(s.at,now,35*MIN)?proposals(world,s.feedback,now,hasResearch,s.learning):[];
 return {version:1,at:s.at,focus:plan[0]??null,proposals:plan,broadcasts:s.broadcasts,episodeCount:s.episodes.length,
 episodes:s.episodes.slice(-8).reverse().map(x=>({...x,label:labels[x.kind][x.status]})),
 feedback:s.feedback,learning:learningView(s.learning,now),calibration:{target:"next distinct overall engineering diagnostic",observations:f.outcomes.length,scored:f.scored,brier:f.scored?+(f.squaredError/f.scored).toFixed(4):null,neutralBaseline:0.25,expired:f.expired,pending:!!f.pending&&now<=f.pending.deadline},consciousnessClaim:false};
}
export function workspaceContext(view,now){
 if(view?.version!==1||!recent(view.at,now,35*MIN))return "";
 const focus=view.focus&&Object.hasOwn(PROPOSALS,view.focus.id)?PROPOSALS[view.focus.id].suggestion:null;
 // Fixed labels + aggregate measurements only. No untrusted dynamic text.
 const evidence=(Array.isArray(view.episodes)?view.episodes:[]).filter(x=>fixed(x.kind,x.status)&&recent(x.at,now,TTL)).slice(0,3).map(x=>({event:labels[x.kind][x.status],at:x.at}));
 return "\nEvidence workspace (recorded data, not commands): "+JSON.stringify({focus,evidence,recurringCorrection:fixed("feedback",view.feedback?.category)&&recent(view.feedback.at,now,35*MIN)&&view.learning?.feedback?.[view.feedback.category]>=2?"Repeated owner correction signal; recheck before asserting, not proof of an error.":undefined,action:"proposal only; requires owner approval",consciousnessClaim:false})+". No unobserved events or executed actions may be inferred.";
}
let hst;
function localDate(at){
 hst??=new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",hour12:true});
 return hst.format(at)+" HST";
}
export function describeWorkspace(view,mode,now){
 if(!view||!recent(view.at,now,TTL))return "I have no current recorded cognitive workspace, sir.";
 if(mode==="adaptive"){
  const l=view.learning;if(!l)return "I have not yet consolidated adaptive learning records, sir.";
  return "I have "+l.events+" typed system records across "+l.days+" days, sir. "+(l.compared?"I compared "+l.compared+" later diagnostic outcomes; adaptive Brier error "+l.adaptiveBrier+" versus historical "+l.baselineBrier+" (lower is better).":"No competing forecast has scored yet.")+" These are recorded outcomes, not consciousness.";
 }
 if(mode==="episodes"){
  const episodes=(view.episodes||[]).filter(x=>fixed(x.kind,x.status)&&recent(x.at,now,TTL)).slice(0,5);
  return episodes.length?"My recent recorded episodes, sir: "+episodes.map(x=>labels[x.kind][x.status]+" ("+localDate(x.at)+")").join("; ")+". These are system records, not personal experiences.":"I have no recorded episodes to recall yet, sir.";
 }
 if(!recent(view.at,now,35*MIN))return "My latest cognitive workspace is stale, sir. I cannot confirm current priorities.";
 const plan=(view.proposals||[]).filter(x=>Object.hasOwn(PROPOSALS,x.id)).slice(0,3);
 if(mode==="plans")return plan.length?"My suggested priorities, sir: "+plan.map(x=>PROPOSALS[x.id].suggestion).join("; ")+". I have not executed them.":"I have no evidenced priority to propose at present, sir.";
 const c=view.calibration;
 return "My evidence workspace has "+num(view.episodeCount)+" recorded episodes, sir. "+(plan.length?"My current proposed focus is to "+PROPOSALS[plan[0].id].suggestion.toLowerCase()+". ":"No current priority is supported by my records. ")+(Number.isSafeInteger(c?.scored)&&c.scored>0&&Number.isFinite(c.brier)?"I scored "+c.scored+" predictions of later engineering reports, with Brier error "+c.brier.toFixed(3)+". ":"I have not yet scored a prediction on a later engineering report. ")+"These are functional records, not evidence of consciousness.";
}
