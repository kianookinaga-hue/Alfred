// V45: context-sensitive, deterministic initiative. No external tools or model-generated claims.
import {proactiveCandidate} from "./messages-store.mjs";
const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,KEY="v45-initiative",MESSAGES="v42-messages";
const levels={low:{max:2,gap:3*HOUR},normal:{max:4,gap:60*MIN},high:{max:6,gap:45*MIN}};
const fresh=(value,epoch)=>value?.epoch===epoch?value:{epoch,enabled:true,wellness:true,level:"normal",attempts:[]};
const day=now=>new Date(now-10*HOUR).toISOString().slice(0,10);
const validAt=(x,now,epoch)=>Number.isFinite(x?.at)&&x.at>0&&x.at<=now&&x.at>=epoch;
const safeTopics=[
 ["batcomputer",/\bbat\s?computer\b/i,"Sir, how is the Batcomputer project coming along?"],
 ["voice",/\b(?:voice|speech|microphone|transcription|alfred app)\b/i,"Sir, how did your Alfred testing go? Is there anything you would like to revisit?"],
 ["project",/\b(?:project|coding|programming|build|website|app|design)\b/i,"Sir, how is that project coming along? Anything you would like a hand with?"],
 ["study",/\b(?:study|class|school|exam|homework|assignment)\b/i,"Sir, how are you getting on with your studies?"],
 ["work",/\b(?:work shift|shift|work schedule|job|workday)\b/i,"Sir, how did things go with work?"],
 ["wellness",/\b(?:wellbeing|well-being|health|taking care of myself|diabetes|glucose|sleep|rest|hydration)\b/i,"Sir, you mentioned looking after yourself earlier. How are you getting on?"]
];
const plan=/\b(?:i(?:'m| am| was) (?:still |trying to )?(?:working|building|testing|fixing|studying|planning|struggling)|i (?:still |really )?(?:need|want|have) to|i(?:'ll| will) (?:work|build|test|fix|study|check|try|finish)|i haven'?t finished|we (?:still )?need to)\b/i;
const closing=/\b(?:all done|(?:i|we) (?:finally )?(?:finished|fixed|solved)|(?:it is|it's) (?:done|fixed|working)|never mind|forget it|drop it|leave me alone|give me (?:some )?space|no longer|don'?t|do not|won't|not now|busy|good ?night|going to sleep)\b/i;
export function initiativeIntent(raw){
 const q=String(raw||"").trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?/i,"").replace(/[.!?]+$/,"").trim().toLowerCase();
 if(/^(?:initiative settings|(?:show|list) (?:my |your )?(?:initiative|proactive messaging) settings|how often (?:will|do) you message me)$/.test(q))return {op:"status"};
 if(/^(?:initiative|proactive messaging) (on|off)$/.test(q))return {op:"enabled",value:q.endsWith("on")};
 if(/^(?:stop checking in|stop messaging me proactively|stop sending proactive messages)$/.test(q))return {op:"enabled",value:false};
 if(/^(?:start checking in|you can message me on your own|resume proactive messaging)$/.test(q))return {op:"enabled",value:true};
 const m=q.match(/^initiative (low|normal|high)$/);if(m)return {op:"level",value:m[1]};
 const w=q.match(/^initiative wellness (on|off)$/);if(w)return {op:"wellness",value:w[1]==="on"};
 return null;
}
export async function initiativeSettings(store,epoch,cmd){
 return store.transaction(async tx=>{
  const s=fresh(await tx.get(KEY),epoch);
  if(cmd.op==="enabled")s.enabled=cmd.value===true;
  if(cmd.op==="wellness")s.wellness=cmd.value===true;
  if(cmd.op==="level"&&Object.hasOwn(levels,cmd.value))s.level=cmd.value;
  if(cmd.op!=="status")await tx.put(KEY,s);
  const l=levels[s.level]||levels.normal;
  return "Sir, independent initiative is "+(s.enabled?"on":"off")+", frequency "+s.level+" (up to "+l.max+" unsolicited messages per rolling 24 hours, at least "+l.gap/MIN+" minutes apart). General wellness check-ins are "+(s.wellness?"on":"off")+". I may stay silent; your scheduled reminders still work.";
 });
}
export async function initiativeState(store,epoch){return fresh(await store.get(KEY),epoch);}
export function userActivity(view,ledger,now,epoch){
 const rows=(ledger?.epoch===epoch?ledger.rows:[])||[];
 const voice=view?.workspaceEpoch===epoch?view.voice?.recent||[]:[];
 const recent=[...rows.filter(r=>r.role==="user"&&validAt(r,now,epoch)).map(r=>({at:r.at,text:r.text,id:r.id,source:"text"})),
  ...voice.filter(r=>r.role==="user"&&validAt(r,now,epoch)).map(r=>({at:r.at,text:r.content,id:"voice:"+r.at,source:"voice"}))].sort((a,b)=>b.at-a.at).slice(0,8);
 const latest=recent[0]||null;
 const msgLast=rows.filter(r=>r.role==="user"&&validAt(r,now,epoch)).at(-1)?.at||0;
 return {latest,recent,msgLast,pending:!!(ledger?.epoch===epoch&&ledger.pending&&now-ledger.pending.at<2*MIN),lastVoiceSession:view?.workspaceEpoch===epoch&&validAt({at:view.voice?.lastSession},now,epoch)?view.voice.lastSession:0};
}
function eligible(s,legacy,now,key){
 const l=levels[s.level]||levels.normal,recent=s.attempts.filter(a=>a.at>now-DAY&&a.at<=now);
 const old=legacy?.epoch===s.epoch&&legacy.day===day(now)?legacy:null;
 const oldCount=old?.keys?.length||0;
 return s.enabled&&recent.length+oldCount<l.max&&now-Math.max(old?.last||0,...recent.map(a=>a.at))>=l.gap&&!s.attempts.some(a=>a.key===key)&&!old?.keys?.includes(key);
}
function socialAllowed(s,latest,now){return latest&&s.attempts.every(a=>!a.social||a.at<latest.at||a.at>now);}
export function chooseInitiative({view,ledger,state,legacy,epoch,now,quiet=false,recovery=null}){
 if(!state.enabled||quiet||view?.workspaceEpoch!==epoch||!view.unified?.current||view.unified.paused||view.presence?.paused||!Number.isFinite(view.unified.at)||now-view.unified.at>15*MIN||view.unified.at>now)return null;
 const activity=userActivity(view,ledger,now,epoch),{latest,pending,lastVoiceSession}=activity;
 if(pending)return null;
 // User requests for space in either channel suppress even evidence-based pushes temporarily.
 const latestText=String(latest?.text||"").trim().replace(/’/g,"'");
 const rest=/^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:not now|leave me alone|give me (?:a moment|some space)|i'm busy|don't interrupt|be quiet|good ?night|i'm going to sleep)[.!? ]*$/i;
 if(latest&&rest.test(latestText)&&now-latest.at<(/night|sleep/i.test(latestText)?10:2)*HOUR)return null;
 const excluded=[...state.attempts.map(x=>x.key),...(legacy?.epoch===epoch?legacy.keys||[]:[])];
 // Only a verified recovered read-only plan may generate this generic update.
 if(recovery&&/^[a-f0-9]{12}$/.test(recovery.id)&&recovery.at<=now&&now-recovery.at<HOUR){
  const key="recovered:"+recovery.id;
  if(eligible(state,legacy,now,key))return {key,kind:"recovery",text:"Sir, I completed a previously interrupted review. Ask me to show plan "+recovery.id+" for the verified results.",social:false,msgLast:activity.msgLast};
 }
 // Existing verified, non-clinical evidence remains highest priority.
 const evidence=proactiveCandidate(view,now,excluded);
 if(evidence&&eligible(state,legacy,now,evidence.key))return {...evidence,kind:"evidence",social:false,msgLast:activity.msgLast};
 if(!latest||!socialAllowed(state,latest,now)||now-latest.at<45*MIN||now-latest.at>7*DAY||now-lastVoiceSession<20*MIN)return null;
 const text=String(latest.text||"").replace(/’/g,"'");
 if(closing.test(text))return null;
 let topic,source;
 for(const turn of activity.recent){
  const t=String(turn.text||"").replace(/’/g,"'");
  if(now-turn.at>36*HOUR||closing.test(t))break;
  const match=plan.test(t)?safeTopics.find(([,regex])=>regex.test(t)):null;
  if(match){topic=match;source=turn;break}
 }
 let candidate;
 if(topic&&(topic[0]!=="wellness"||state.wellness))candidate={kind:topic[0]==="wellness"?"wellness":"followup",key:"follow:"+source.id+":"+topic[0],text:topic[2]};
 else if(state.wellness&&now-latest.at>=4*HOUR)candidate={kind:"wellness",key:"wellness:"+latest.id,text:"Sir, how are you doing today? I hope you've had a moment to look after yourself."};
 else if(now-latest.at>=2*HOUR&&/\b(?:hello|good morning|good afternoon|how are you|my day|today was|long day)\b/i.test(text))candidate={kind:"conversation",key:"conversation:"+latest.id,text:"Sir, how has your day been so far?"};
 if(!candidate||!eligible(state,legacy,now,candidate.key))return null;
 return {...candidate,social:true,msgLast:activity.msgLast,sourceAt:latest.at};
}
// Atomically claim before any notification; no retries after an uncertain provider outcome.
export async function reserveInitiative(store,epoch,candidate,now){
 return store.transaction(async tx=>{
  const state=fresh(await tx.get(KEY),epoch),legacy=await tx.get("v42-proactive"),ledger=await tx.get(MESSAGES);
  if(!candidate||!eligible(state,legacy,now,candidate.key)||ledger?.epoch===epoch&&ledger.pending&&now-ledger.pending.at<2*MIN)return null;
  const msgLast=ledger?.epoch===epoch?(ledger.rows||[]).filter(x=>x.role==="user"&&validAt(x,now,epoch)).at(-1)?.at||0:0;
  if(msgLast!==candidate.msgLast||candidate.social&&(!socialAllowed(state,{at:candidate.sourceAt},now)||candidate.kind==="wellness"&&!state.wellness))return null;
  const id=crypto.randomUUID();state.attempts=[...state.attempts.filter(a=>a.at>now-7*DAY&&a.at<=now).slice(-63),{key:candidate.key,id,at:now,social:candidate.social,kind:candidate.kind,status:"claimed"}];await tx.put(KEY,state);return id;
 });
}
export async function initiativeMayDeliver(store,epoch,id,candidate,now){
 const state=await initiativeState(store,epoch),ledger=await store.get(MESSAGES);
 const msgLast=ledger?.epoch===epoch?(ledger.rows||[]).filter(x=>x.role==="user"&&validAt(x,now,epoch)).at(-1)?.at||0:0;
 return state.enabled&&state.attempts.some(a=>a.id===id&&a.status==="claimed")&&msgLast===candidate.msgLast&&!(ledger?.epoch===epoch&&ledger.pending&&now-ledger.pending.at<2*MIN)&&!(candidate.kind==="wellness"&&!state.wellness);
}
export async function finishInitiative(store,epoch,id,accepted){
 return store.transaction(async tx=>{const s=fresh(await tx.get(KEY),epoch),a=s.attempts.find(a=>a.id===id);if(a?.status==="claimed"){a.status=accepted?"accepted":"failed";await tx.put(KEY,s)}});
}
export function initiativePreview(tag){
 if(tag.startsWith("initiative-recovery-"))return "Sir, I completed a previously interrupted review.";
 if(tag.startsWith("initiative-followup-"))return "Sir, how are things coming along?";
 if(tag.startsWith("initiative-wellness-"))return "Sir, how are you doing today?";
 if(tag.startsWith("initiative-conversation-"))return "Sir, how has your day been so far?";
 return null;
}
