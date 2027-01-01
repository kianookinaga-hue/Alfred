// Functional metacognition: bounded evidence, correction signals and calibrated
// predictions. No model calls, actions, external search, raw transcript storage,
// prompt rewriting, biometric inputs or claim of consciousness.
import { incidentCall, incidentDenied } from "./incident-control.js";

export const METACOGNITION_KEY = "alfred-metacognition-v1";
const VERSION = 1;
const MINUTE = 60_000, FRESH = 35 * MINUTE, HORIZON = 45 * MINUTE;
const SEVEN_DAYS = 7 * 24 * 60 * MINUTE, LIMIT = 64, SEEN_LIMIT = 256;
const time = value => Number.isSafeInteger(value) && value >= 0;
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const categories = Object.freeze({
  transcript: {
    pattern: /^(?:you (?:misheard|misunderstood) me|that(?:'s| is) not what i (?:said|meant)|i (?:said|meant)\b.*\bnot\b|no[, ]+i meant\b)/i,
    label: "speech or meaning clarification",
    guidance: "When the latest meaning is genuinely unclear, ask one short clarification. Use the user's latest correction immediately; do not invent a new request."
  },
  continuity: {
    pattern: /^(?:you (?:forgot|don't remember|do not remember) (?:what|that|our|your|the)|you (?:said|told me) (?:that|this) (?:earlier|before)|you keep forgetting\b)/i,
    label: "conversation continuity",
    guidance: "Check the actual recent exchange before contradicting the user about a previous statement. If the earlier exchange is missing, state that limitation."
  },
  action: {
    pattern: /^(?:you (?:said|claimed) you (?:saved|sent|deployed|finished|completed|created|added|fixed|did)\b.{0,100}\bbut\b|you (?:didn't|did not) actually (?:save|send|deploy|finish|complete|create|add|fix|do)\b)/i,
    label: "action confirmation",
    guidance: "Separate intention from confirmed completion. Check an available receipt before claiming an action succeeded; never repeat a side effect merely to correct wording."
  },
  repetition: {
    pattern: /^(?:you keep (?:repeating|saying)\b|you already (?:said|told me) that\b|please stop repeating\b)/i,
    label: "repetitive replies",
    guidance: "Avoid repeated boilerplate and unnecessary greetings. Answer the latest request directly, and preserve useful details."
  },
  correction: {
    pattern: /^(?:you (?:got (?:that|it) wrong|made a mistake|are wrong|were wrong)|that's (?:incorrect|wrong)|that is (?:incorrect|wrong)|let me correct you)\b/i,
    label: "answer correction",
    guidance: "Acknowledge a specific correction, check relevant evidence, and revise the answer when justified. A user correction is feedback, not independently verified fact."
  }
});
const knownCategory = key => typeof key === "string" && Object.hasOwn(categories, key);
const validProbability = value => Number.isFinite(value) && value >= 0 && value <= 1;
const fresh = (at,now,age=FRESH) => time(at) && time(now) && at <= now && now-at <= age;

export function newMetacognitionState(){
  return {version:VERSION,recordedAt:null,cycles:0,historyReadable:false,engineeringReadable:false,
    seen:[],corrections:[],observations:[],predictions:[],pending:null,expired:0};
}

// Only explicit user feedback immediately after an assistant message is considered.
// It is a signal, not an independently established mistake. The hash is an internal
// dedupe token for the pair, never an instruction or part of the public report.
// Same allowlisted classifier for immediate voice feedback and scheduled review.
export function classifyCorrection(value){
  if(typeof value!=="string")return null;
  const text=value.trim().slice(0,1200).replace(/^(?:hey )?alfred[,! ]+/i,"");
  return Object.keys(categories).find(key=>categories[key].pattern.test(text))||null;
}
export function immediateCorrectionContext(category){
  return knownCategory(category)?"\nRecent owner correction signal (not verified fact): "+categories[category].guidance:"";
}
export async function collectCorrectionSignals(history){
  if(!Array.isArray(history))return [];
  const recent=history.slice(-40), signals=[];
  for(let i=1;i<recent.length;i++){
    const prev=recent[i-1],msg=recent[i];
    if(prev?.role!=="assistant"||msg?.role!=="user"||typeof prev.content!=="string"||typeof msg.content!=="string")continue;
    const category=classifyCorrection(msg.content);
    if(!category)continue;
    const pair=JSON.stringify([prev.content.slice(0,1500),msg.content.slice(0,1200)]);
    const digest=await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pair));
    const id=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
    signals.push({id,category});
  }
  return signals;
}

export function readDiagnosticObservation(report,now){
  const at=typeof report?.at==="string"?Date.parse(report.at):NaN;
  if(!fresh(at,now)||!Array.isArray(report?.checks))return null;
  const checks=report.checks.filter(check=>check?.name==="memory-read");
  if(checks.length!==1||typeof checks[0].ok!=="boolean")return null;
  return {at,ok:checks[0].ok};
}

// Restore only the fixed schema. Corrupted state is not learned from.
function restore(state){
  if(!state||state.version!==VERSION||!time(state.cycles)||!(state.recordedAt===null||time(state.recordedAt))||
     !Array.isArray(state.seen)||!Array.isArray(state.corrections)||!Array.isArray(state.observations)||!Array.isArray(state.predictions)||
     state.seen.length>SEEN_LIMIT||state.corrections.length>LIMIT||state.observations.length>LIMIT||state.predictions.length>LIMIT||
     !time(state.expired))return newMetacognitionState();
  const validObservation=o=>time(o?.at)&&typeof o.ok==="boolean"&&o.at<=state.recordedAt;
  const validPending=p=>time(p?.issuedAt)&&time(p?.deadline)&&p.deadline===p.issuedAt+HORIZON&&validProbability(p.probability)&&p.issuedAt<=state.recordedAt;
  if(!state.seen.every(validHash)||!state.corrections.every(c=>knownCategory(c?.category)&&time(c.at)&&c.at<=state.recordedAt)||
     !state.observations.every(validObservation)||!state.predictions.every(p=>validPending(p)&&time(p.observedAt)&&p.observedAt>p.issuedAt&&p.observedAt<=p.deadline&&p.observedAt<=state.recordedAt&&typeof p.ok==="boolean")||
     !(state.pending===null||validPending(state.pending)))return newMetacognitionState();
  if(state.recordedAt===null&&(state.cycles!==0||state.seen.length||state.corrections.length||state.observations.length||state.predictions.length||state.pending||state.expired))return newMetacognitionState();
  return {
    version:VERSION,recordedAt:state.recordedAt,cycles:state.cycles,
    historyReadable:state.historyReadable===true,engineeringReadable:state.engineeringReadable===true,
    seen:state.seen.slice(),corrections:state.corrections.map(({category,at})=>({category,at})),
    observations:state.observations.map(({at,ok})=>({at,ok})),
    predictions:state.predictions.map(({issuedAt,deadline,probability,observedAt,ok})=>({issuedAt,deadline,probability,observedAt,ok})),
    pending:state.pending?{issuedAt:state.pending.issuedAt,deadline:state.pending.deadline,probability:state.pending.probability}:null,
    expired:state.expired
  };
}

export function reflect(previous,{signals=[],historyReadable=false,engineeringReadable=false,observation=null,now}){
  if(!time(now))throw new TypeError("Invalid reflection time");
  const s=restore(previous);
  // The same 15-minute slot cannot count twice; ignore delayed and out-of-order cron calls.
  if(s.recordedAt!==null&&Math.floor(now/(15*MINUTE))<=Math.floor(s.recordedAt/(15*MINUTE)))return s;
  s.recordedAt=now;s.cycles=Math.min(Number.MAX_SAFE_INTEGER,s.cycles+1);
  s.historyReadable=historyReadable===true;s.engineeringReadable=engineeringReadable===true&&fresh(observation?.at,now)&&typeof observation.ok==="boolean";
  s.corrections=s.corrections.filter(c=>fresh(c.at,now,SEVEN_DAYS));
  const seen=new Set(s.seen);
  if(s.historyReadable&&Array.isArray(signals))for(const signal of signals.slice(-40)){
    if(!validHash(signal?.id)||!knownCategory(signal.category)||seen.has(signal.id))continue;
    seen.add(signal.id);s.corrections.push({category:signal.category,at:now});
  }
  s.seen=[...seen].slice(-SEEN_LIMIT);s.corrections=s.corrections.slice(-LIMIT);

  const observed=s.engineeringReadable&&fresh(observation?.at,now)&&typeof observation.ok==="boolean"&&
    (s.observations.length===0||observation.at>s.observations.at(-1).at)?{at:observation.at,ok:observation.ok}:null;
  // The next independently recorded check must occur AFTER the prediction was
  // issued and within the horizon. Missing/stale checks never become failures.
  if(s.pending&&observed&&observed.at>s.pending.issuedAt&&observed.at<=s.pending.deadline){
    s.predictions.push({...s.pending,observedAt:observed.at,ok:observed.ok});
    s.predictions=s.predictions.slice(-LIMIT);s.pending=null;
  }
  if(s.pending&&now>s.pending.deadline){s.pending=null;s.expired=Math.min(Number.MAX_SAFE_INTEGER,s.expired+1);}
  if(observed){
    s.observations=[...s.observations,observed].slice(-LIMIT);
    // A deliberately simple, inspectable model, trained only on past check outcomes.
    // Laplace smoothing avoids absolute confidence.
    if(!s.pending&&s.observations.length>=3){
      const probability=(s.observations.filter(o=>o.ok).length+1)/(s.observations.length+2);
      s.pending={issuedAt:now,deadline:now+HORIZON,probability};
    }
  }
  return s;
}

export function summarizeMetacognition(state,now=Date.now()){
  const s=restore(state);
  if(s.recordedAt===null)return null;
  const counts=Object.fromEntries(Object.keys(categories).map(key=>[key,s.corrections.filter(c=>c.category===key&&fresh(c.at,now,SEVEN_DAYS)).length]));
  const priorities=Object.keys(categories).filter(key=>counts[key]>0).sort((a,b)=>counts[b]-counts[a]).slice(0,3);
  const scored=s.predictions.length;
  // A fixed 50/50 reference has Brier 0.25. Lower is better, but this is
  // not external validation or evidence that the overall assistant improved.
  const brier=scored?s.predictions.reduce((n,p)=>n+(p.probability-Number(p.ok))**2,0)/scored:null;
  const last=s.observations.at(-1);
  return {version:VERSION,recordedAt:s.recordedAt,cycles:s.cycles,
    historyReadable:s.historyReadable,engineeringReadable:s.engineeringReadable,
    corrections:counts,reviewPriorities:priorities,
    diagnostic:{lastObservedAt:last?.at??null,status:s.engineeringReadable&&last&&fresh(last.at,now)?(last.ok?"passed":"failed"):"unknown"},
    calibration:{observations:s.observations.length,scored,expired:s.expired,brier,neutralBaseline:0.25,pending:!!s.pending&&now<=s.pending.deadline}};
}

export function metacognitionIntent(input){
  const q=String(input??"").trim().replace(/^(?:hey )?alfred[,! ]+/i,"").replace(/[.!?]+$/,"").trim();
  return /^(?:what have you learned from (?:your|our|my) (?:mistakes|corrections|feedback)|how are you learning from (?:your|our|my) (?:mistakes|corrections|feedback)|(?:show|give|tell) me (?:your |about your )?(?:reflection report|metacognitive report|metacognition|learning report)|(?:check|report) your (?:reflection|metacognition)|how is your metacognitive core)$/i.test(q);
}

export function describeMetacognition(report,now=Date.now()){
  if(report?.version!==VERSION||!time(report.recordedAt))return "My metacognitive core has not recorded a review yet. I cannot claim that I have learned from a recorded correction.";
  if(!fresh(report.recordedAt,now))return "My last metacognitive review is stale. I cannot confirm a current learning or prediction report.";
  const keys=Array.isArray(report.reviewPriorities)?report.reviewPriorities.filter(knownCategory).slice(0,3):[];
  const count=Object.keys(categories).reduce((n,key)=>n+(time(report.corrections?.[key])&&report.corrections[key]<=LIMIT?report.corrections[key]:0),0);
  const calibration=report.calibration;
  const scored=time(calibration?.scored)&&calibration.scored<=LIMIT?calibration.scored:0;
  return [
    "I have completed "+(time(report.cycles)?report.cycles:0)+" recorded metacognitive reviews.",
    report.historyReadable!==true?"Conversation feedback was unavailable in the latest review.":count?"I recorded "+count+" distinct recent correction signals, not independently proven mistakes.":"I have not recorded any distinct recent explicit correction signals.",
    keys.length?"My current improvement priorities are "+keys.map(key=>categories[key].label).join(", ")+".":"I have no correction-based priorities yet.",
    report.diagnostic?.status==="passed"?"The latest recorded memory-read check passed.":report.diagnostic?.status==="failed"?"The latest recorded memory-read check failed; it needs review.":"I cannot confirm a fresh memory-read check.",
    scored&&validProbability(calibration.brier)?"I have scored "+scored+" predictions against later engineering checks. My rolling Brier error is "+calibration.brier.toFixed(3)+", compared with a fixed 50-50 reference of 0.250. This is a limited diagnostic measure.":"I do not yet have scored predictions against later checks.",
    "These are functional reflection and evaluation records, not evidence of consciousness."
  ].join(" ");
}

// Only fixed, allowlisted developer-authored guidance reaches the prompt. Neither
// correction text, hashes, model-generated goals nor arbitrary strings are injected.
// This is not a second model call and does not alter the speech pipeline.
export function metacognitionContext(report,now=Date.now()){
  if(report?.version!==VERSION||!fresh(report.recordedAt,now)||report.historyReadable!==true||!Array.isArray(report.reviewPriorities))return "";
  const keys=[...new Set(report.reviewPriorities.filter(knownCategory))].filter(key=>time(report.corrections?.[key])&&report.corrections[key]>0&&report.corrections[key]<=LIMIT).slice(0,3);
  return keys.length?"\nApply these bounded conversation-quality reminders when relevant; they are not evidence of specific errors or authorization for tools:\n"+keys.map(key=>"- "+categories[key].guidance).join("\n"):"";
}
export async function readMetacognition(env){
  try{return await env.MEMORY.get(METACOGNITION_KEY,"json")}catch{return null}
}
async function safeRead(kv,key){
  try{return {ok:true,value:await kv.get(key,"json")}}catch{return {ok:false,value:null}}
}

export async function metacognitiveCycle(env,store,now,epoch,{security=()=>incidentCall(env,"status"),clock=Date.now}={}){
  if(!time(now)||!env.MEMORY)return null;
  const allowed=state=>!!state&&!incidentDenied(state)&&(state.revokedBefore||0)===(epoch||0);
  if(!allowed(await security()))return null;
  const [history,engineering]=await Promise.all([safeRead(env.MEMORY,"alfred-unified-history"),safeRead(env.MEMORY,"engineering:last-report")]);
  const historyReadable=history.ok&&Array.isArray(history.value);
  const signals=historyReadable?await collectCorrectionSignals(history.value):[];
  const observation=readDiagnosticObservation(engineering.value,now);
  // Honor containment even if security changed during the reads. Never send
  // notifications or execute tools from this cycle.
  if(!allowed(await security())||Math.abs(clock()-now)>MINUTE)return null;
  const report=await store.transaction(async tx=>{
    const previous=await tx.get(METACOGNITION_KEY);
    const next=reflect(previous,{signals,historyReadable,engineeringReadable:engineering.ok,observation,now});
    if(previous?.recordedAt!==next.recordedAt)await tx.put(METACOGNITION_KEY,next);
    return summarizeMetacognition(next,now);
  });
  // Counts-only mirror: no transcript snippets, fingerprint, raw evidence or pending prediction.
  if(report&&allowed(await security())){
    try{await env.MEMORY.put(METACOGNITION_KEY,JSON.stringify(report))}catch{}
    return report;
  }
  return null;
}
