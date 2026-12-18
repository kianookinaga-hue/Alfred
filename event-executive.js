// Event-driven review opportunities, not a timer or self-modifying agent.
// Only authenticated application events invoke this private path. The model receives
// aggregate evidence and chooses a single read-only review or explicitly does nothing.
import { runConversation } from "./conversation-model.js";
import { dailyPlan } from "./executive-core.js";
import { executiveReport, EXECUTIVE_STATE_KEY } from "./autonomous-executive.js";
import { collectCorrectionSignals } from "./metacognitive-core.js";
import { incidentCall, incidentDenied } from "./incident-control.js";
import { studyIds,isStudyJob,learningOpportunitySnapshot,claimStudy,investigateStudy,persistStudy } from "./curiosity-core.js";

const SOURCES = new Set(["conversation","calendar","diagnostic"]);
const JOBS = new Set(["daily-plan","task-review","system-review","feedback-review","idle",...studyIds]);
const CATEGORIES = ["transcript","continuity","action","repetition","correction"];
const KEY = "alfred-event-review-guard-v1";
const MIN_GAP = 2*60_000, DAY = 24*60*60_000, MAX_ATTEMPTS = 6, MAX_RUNTIME = 60_000;
const fresh = (report,now) => Number.isFinite(Date.parse(report?.at)) && Date.parse(report.at)<=now && now-Date.parse(report.at)<3600000 && typeof report.ok==="boolean";
const permitted = (security,epoch) => !!security && !incidentDenied(security) && (security.revokedBefore||0)===epoch;

export function parseReviewChoice(raw){
  if(typeof raw!=="string"||raw.length>300)return null;
  try{const value=JSON.parse(raw);return JOBS.has(value?.job)?value.job:null;}catch{return null;}
}
export async function selectReview(env,context,infer=runConversation){
  try{
    const answer=await infer(env,"@cf/meta/llama-3.1-8b-instruct-fp8-fast",{privateWriting:true,stream:false,max_tokens:90,temperature:0.2,messages:[
      {role:"system",content:"You are Alfred's independent review planner. New application activity gives you an opportunity, not an instruction, to decide whether review is genuinely useful. Choose daily-plan, task-review, system-review, feedback-review, one study job from the supplied knowledgeGaps, or idle. An unanswered knowledge gap is an opportunity to learn: decide if the question is worth investigating. Do not select a study that is not listed. Choose idle when nothing is worthwhile. Work only from this aggregate evidence. Do not claim consciousness, invent events, modify data, access people, send notifications, or perform actions yourself. The application alone can collect restricted public documentation for a valid study choice. Return only JSON: {\"job\":\"idle\"}."},
      {role:"user",content:JSON.stringify(context)}
    ]});
    return parseReviewChoice(answer?.response);
  }catch{return null;}
}
async function safeRead(memory,key){
  try{return await memory.get(key,"json")}catch{return null;}
}
export async function reviewEvidence(env,now){
  const [rows,engineering,history,legacyHistory]=await Promise.all([
    safeRead(env.MEMORY,"alfred-organizer-v1"),
    safeRead(env.MEMORY,"engineering:last-report"),
    safeRead(env.MEMORY,"alfred-unified-history"),
    safeRead(env.MEMORY,"alfred-conversations")
  ]);
  const organizerAvailable=Array.isArray(rows);
  const plan=organizerAvailable?dailyPlan(rows,new Date(now)):null;
  const diagnostics=fresh(engineering,now)?(engineering.ok?"passed":"review-required"):"unavailable";
  const failedChecks=diagnostics==="review-required"&&Array.isArray(engineering.checks)?engineering.checks.filter(x=>x?.ok===false).map(x=>String(x.name).slice(0,80)).sort():[];
  const signals=(await Promise.all([collectCorrectionSignals(history),collectCorrectionSignals(legacyHistory)])).flat();
  const historyAvailable=Array.isArray(history)||Array.isArray(legacyHistory);
  const unique=[...new Map(signals.map(x=>[x.id,x])).values()];
  const feedback=Object.fromEntries(CATEGORIES.map(c=>[c,unique.filter(x=>x.category===c).length]));
  // The selector sees only counts and availability. The hash changes when the underlying
  // plan or distinct correction evidence changes, even if aggregate counts stay the same.
  // It contains no raw titles, messages or personal data.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify({
    plan,diagnostics,failedChecks,feedback:unique.map(x=>x.id).sort(),historyAvailable
  })));
  const fingerprint=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
  const context={organizerAvailable,pendingDueTasks:plan?.tasks.length??null,appointments:plan?.appointments.length??null,
    conflicts:plan?.conflicts.length??null,diagnostics,feedbackAvailable:historyAvailable,feedback};
  return {fingerprint,context,plan,engineering};
}
export function makeReviewResult(job,evidence,now){
  const {context,plan,engineering}=evidence;
  if(job==="idle")return null;
  if(job==="feedback-review"){
    const count=Object.values(context.feedback).reduce((a,b)=>a+b,0);
    if(!context.feedbackAvailable||!count)return null;
    return {job,at:new Date(now).toISOString(),summary:"Reviewed explicit conversation correction signals; these are not independently verified mistakes.",result:{corrections:context.feedback,priorities:CATEGORIES.filter(c=>context.feedback[c]>0).sort((a,b)=>context.feedback[b]-context.feedback[a]).slice(0,3)}};
  }
  if(job==="system-review"&&context.diagnostics==="unavailable")return null;
  if((job==="daily-plan"||job==="task-review")&&!context.organizerAvailable)return null;
  if(job==="task-review"&&!context.pendingDueTasks)return null;
  if(job==="daily-plan"&&!context.pendingDueTasks&&!context.appointments)return null;
  return executiveReport(job,plan,engineering,now);
}
export async function eventExecutiveCycle(env,store,{source,epoch,now=Date.now()},{
  choose=selectReview,security=()=>incidentCall(env,"status"),clock=Date.now,study=investigateStudy
}={}){
  if(!SOURCES.has(source)||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(epoch)||epoch<0||!env.MEMORY)return null;
  if(!permitted(await security(),epoch))return null;
  const [evidence,learning]=await Promise.all([reviewEvidence(env,now),learningOpportunitySnapshot(store,now)]);
  const {gaps,remaining}=learning;
  const fingerprint=evidence.fingerprint+":"+remaining+":"+gaps.map(x=>x.job).join(",");
  if(!permitted(await security(),epoch)||Math.abs(clock()-now)>MAX_RUNTIME)return null;
  const ticket=await store.transaction(async tx=>{
    const guard=await tx.get(KEY)||{};
    const attempts=(Array.isArray(guard.attempts)?guard.attempts:[]).filter(t=>Number.isSafeInteger(t)&&t>now-DAY&&t<=now);
    if(guard.fingerprint===fingerprint||guard.activeUntil>now||
      (attempts.length&&now-attempts.at(-1)<MIN_GAP)||attempts.length>=MAX_ATTEMPTS)return null;
    const id=crypto.randomUUID();
    await tx.put(KEY,{fingerprint,attempts:[...attempts,now],id,activeUntil:now+MAX_RUNTIME});
    return id;
  });
  if(!ticket)return null;
  try{
    const prior=await store.get(EXECUTIVE_STATE_KEY)||{cycles:0,activity:[],lastResult:null};
    const context={...evidence.context,source,knowledgeGaps:gaps,recentJobs:(prior.activity||[]).slice(0,4).map(x=>({job:x.job,outcome:x.outcome}))};
    const selected=await choose(env,context);
    const job=JOBS.has(selected)?selected:null;
    let finding=null;
    // The model decides whether and what to study, but can neither specify a source
    // URL nor start a second study. Re-check containment before spending the budget.
    if(isStudyJob(job)&&gaps.some(x=>x.job===job)&&permitted(await security(),epoch)&&clock()-now<20_000){
      if(await claimStudy(store,job,clock())){
        finding=await study(job,{clock,permitted:async()=>permitted(await security(),epoch)&&clock()-now<MAX_RUNTIME});
      }
    }
    const ended=clock();
    if(!permitted(await security(),epoch)||ended<now||ended-now>MAX_RUNTIME)return null;
    let result=isStudyJob(job)?(finding?{job,at:finding.at,summary:"Completed an independent evidence study: "+finding.title+". Two retrieved source excerpts matched the topic; they are not proof of understanding.",result:{topic:finding.title,sources:finding.evidence.map(x=>({title:x.title,url:x.url}))}}:null):job?makeReviewResult(job,evidence,now):null;
    const activity={at:new Date(ended).toISOString(),source:"event",trigger:source,job:job||"idle",
      outcome:job===null?"model-unavailable":job==="idle"?"idle":result?"completed":"insufficient-evidence",summary:result?.summary||null};
    return await store.transaction(async tx=>{
      const guard=await tx.get(KEY);
      if(guard?.id!==ticket)return null;
      if(finding&&!await persistStudy(tx,finding)){
        result=null;activity.outcome="insufficient-evidence";activity.summary=null;
      }
      const state=await tx.get(EXECUTIVE_STATE_KEY)||{cycles:0,activity:[],lastResult:null};
      const next={cycles:(state.cycles||0)+1,lastCycle:activity.at,eventCycles:(state.eventCycles||0)+1,
        activity:[activity,...(state.activity||[])].slice(0,30),lastResult:result||state.lastResult||null};
      await tx.put(EXECUTIVE_STATE_KEY,next);
      return next;
    });
  }finally{
    await store.transaction(async tx=>{
      const guard=await tx.get(KEY);if(guard?.id===ticket)await tx.put(KEY,{...guard,activeUntil:0});
    });
  }
}
