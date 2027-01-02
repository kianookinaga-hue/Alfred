// V47 bounded, owner-authorized task planner. Plans never interpret tool output
// as commands. All state lives in the isolated PushCenter Durable Object.
import {liveRead} from "./ecosystem-tools.js";
const KEY="v47-task-plans", LIMIT=24, LEASE=60000, RECOVERY_DELAY=5*60000, RECOVERY_WINDOW=60*60000;
const READS={status:"Batcomputer status",calendar:"live BatCalendar",notes:"live Batcomputer notes",files:"live Batcomputer filenames",library:"shared BatVision files",archive:"published Drifter Log",local:"test organizer"};
const goals={"review my day":["calendar","local"],"check the batcomputer":["status","files"],"review my project":["status","notes","archive"],"review my apps":["status","calendar","library","archive"]};
export function taskPlanIntent(raw){
 const q=String(raw||"").trim().replace(/^(?:(?:hey )?alfred[, .]+)?(?:please |can you |could you |would you )*/i,"").trim();
 if(/^(?:(?:list|show(?: me)?|read|review) (?:my |your )?task plans|what tasks (?:do you have|are you working on)|what (?:task plans do you have|are your tasks|are you working on)|what(?:'s| is) your task list)[.!?]*$/i.test(q))return {op:"list"};
 // Ordinary speech often omits the command prefix or the colon. Only known
 // read-only review goals can start execution from conversational phrasing.
 const plain=q.toLowerCase().replace(/[.!?]+$/,"").trim();
 if(["review my day","review my project"].includes(plain))
  return {op:"create",goal:plain,auto:true,steps:goals[plain].map(kind=>({kind}))};
 const match=q.match(/^(execute|resume|show|cancel) (?:task )?plan ([a-f0-9]{12})[.!?]?$/i);
 if(match)return {op:match[1].toLowerCase(),id:match[2].toLowerCase()};
 const p=q.match(/^(plan task|do task)(?:\s*:\s*|\s+)([^\n]{1,2000})$/i);
 if(!p)return null;
 const goal=p[2].trim(),auto=p[1].toLowerCase()==="do task";
 const normalized=goal.toLowerCase().replace(/[.!?]$/,"");
 let steps=Object.hasOwn(goals,normalized)?goals[normalized].map(kind=>({kind})):null;
 if(!steps){
  steps=goal.split(/\s*;\s*/).map(piece=>{
   const v=piece.toLowerCase().replace(/[.!?]$/,"");
   const read={"check batcomputer status":"status","list batcalendar":"calendar","list test tasks":"local","list batcomputer notes":"notes","list batcomputer files":"files","list batvision shared files":"library","list drifter log":"archive"}[v];
   if(typeof read==="string")return {kind:read};
   const m=piece.match(/^add test journal entry: (.{1,1000})$/i);
   return m?{kind:"journal",content:m[1].trim()}:null;
  });
 }
 if(!steps.length||steps.length>4||steps.some(s=>!s)||auto&&steps.some(s=>s.kind==="journal"))return {op:"invalid"};
 return {op:"create",goal,auto,steps};
}
const label=s=>s.kind==="journal"?"add a test journal entry":READS[s.kind];
const fresh=(s,epoch)=>s?.epoch===epoch?s:{epoch,plans:[]};
const report=p=>"Plan "+p.id+" — "+p.status+". "+p.steps.map((s,i)=>(i+1)+". "+label(s)+": "+s.status+(s.receipt?" ("+s.receipt+")":"")).join("; ")+".";
export async function taskPlanOperation(store,epoch,cmd,{execute,authorized,clock=Date.now}){
 if(cmd.op==="invalid")return "I can plan a review of your day, Batcomputer, project or apps, or up to four explicit supported steps. Writes require a saved plan and explicit execution, sir.";
 if(!await authorized())return "Task access revoked.";
 const decision=await store.transaction(async tx=>{
  const state=fresh(await tx.get(KEY),epoch),now=clock();
  if(cmd.op==="list")return {reply:state.plans.map(report).join(" ")||"No saved task plans, sir."};
  if(cmd.op==="create"){
   if(state.plans.length>=LIMIT)return {reply:"Task plan capacity reached, sir."};
   const p={id:crypto.randomUUID().replaceAll("-","").slice(0,12),created:now,autoRecover:cmd.auto===true&&cmd.steps.every(s=>Object.hasOwn(READS,s.kind)),status:"planned",steps:cmd.steps.map(s=>({...s,status:"pending",attempts:0}))};
   state.plans.push(p);await tx.put(KEY,state);
   if(!cmd.auto)return {reply:report(p)+" Say execute plan "+p.id+" to authorize these steps."};
   return {id:p.id};
  }
  const p=state.plans.find(x=>x.id===cmd.id);
  if(!p)return {reply:"No matching task plan in this session, sir."};
  if(cmd.op==="show")return {reply:report(p)};
  if(cmd.op==="cancel"){
   if(p.status==="running")return {reply:"The plan has an in-flight step; cancellation has not been confirmed."};
   if(!["completed","uncertain"].includes(p.status)){p.status="cancelled";await tx.put(KEY,state);}
   return {reply:report(p)};
  }
  if(["completed","cancelled","uncertain"].includes(p.status))return {reply:report(p)};
  if(p.status==="running"&&now-p.started<LEASE)return {reply:"This plan is already executing, sir."};
  if(p.status==="running"){
   const pending=p.steps.find(x=>x.status==="running");if(!pending)return {reply:"Plan state could not be verified."};
   pending.status=pending.kind==="journal"?"uncertain":"failed";p.status=pending.kind==="journal"?"uncertain":"paused";await tx.put(KEY,state);
  }
  if(p.status==="uncertain")return {reply:report(p)+" Do not repeat an uncertain journal write; inspect the journal first."};
  if(p.status==="paused"&&cmd.op!=="resume")return {reply:report(p)+" Say resume plan "+p.id+" to retry a failed read."};
  return {id:p.id};
 });
 if(decision.reply)return decision.reply;
 const id=decision.id,token=crypto.randomUUID();
 const claim=await store.transaction(async tx=>{
  const s=fresh(await tx.get(KEY),epoch),p=s.plans.find(x=>x.id===id);
  if(!p||!["planned","paused"].includes(p.status))return null;
  const first=p.steps.find(x=>x.status!=="completed");
  if(!first||first.attempts>=2||first.status==="uncertain")return null;
  p.status="running";p.token=token;p.started=clock();await tx.put(KEY,s);return true;
 });
 if(!claim)return "The task plan cannot be executed again, sir.";
 for(let i=0;i<4;i++){
  const step=await store.transaction(async tx=>{
   const s=fresh(await tx.get(KEY),epoch),p=s.plans.find(x=>x.id===id);
   if(!p||p.token!==token||p.status!=="running")return null;
   const idx=p.steps.findIndex(x=>x.status!=="completed");
   if(idx<0){p.status="completed";p.completedAt=clock();delete p.token;await tx.put(KEY,s);return null;}
   const row=p.steps[idx];
   if(row.attempts>=2){p.status="paused";delete p.token;await tx.put(KEY,s);return null;}
   row.status="running";row.attempts++;p.started=clock();await tx.put(KEY,s);return {...row,idx};
  });
  if(!step)break;
  let receipt=null,revoked=false;
  try{if(!await authorized())revoked=true;else receipt=await execute(step);}catch{}
  await store.transaction(async tx=>{
   const s=fresh(await tx.get(KEY),epoch),p=s.plans.find(x=>x.id===id);
   if(!p||p.token!==token)return;
   const row=p.steps[step.idx];
   row.status=receipt?"completed":step.kind==="journal"&&!revoked?"uncertain":"failed";
   if(receipt)row.receipt=String(receipt).slice(0,500);
   if(!receipt){p.status=row.status==="uncertain"?"uncertain":"paused";p.failedAt=clock();delete p.token;}
   else if(p.steps.every(x=>x.status==="completed")){p.status="completed";p.completedAt=clock();delete p.token;}
   await tx.put(KEY,s);
  });
  if(!receipt)break;
 }
 if(!await authorized())return "Task access revoked. Check your plan after signing in.";
 const p=fresh(await store.get(KEY),epoch).plans.find(x=>x.id===id);
 return p?report(p)+(p.status==="uncertain"?" Inspect the test journal before attempting another write.":p.status==="paused"?" Use resume plan "+id+" to retry a failed read once.":""):"Task receipt unavailable.";
}
// A previously authorized automatic, read-only plan may recover once on a
// later pulse. No new plans, new permissions, writes or unbounded retries.
export async function recoverReadOnlyPlan(store,epoch,options){
 const now=(options.clock||Date.now)();
 if(!await options.authorized())return null;
 const chosen=await store.transaction(async tx=>{
  const state=fresh(await tx.get(KEY),epoch);
  const p=state.plans.find(p=>p.autoRecover===true&&!p.recoveryClaimed&&now-p.created<=RECOVERY_WINDOW&&now>=p.created&&p.steps.every(s=>Object.hasOwn(READS,s.kind))&&(
   p.status==="paused"&&now-p.failedAt>=RECOVERY_DELAY||
   p.status==="running"&&now-p.started>=RECOVERY_DELAY
  )&&p.steps.some(s=>s.status!=="completed"&&s.attempts<2));
  if(!p)return null;
  p.recoveryClaimed=true;await tx.put(KEY,state);return p.id;
 });
 if(!chosen)return null;
 return taskPlanOperation(store,epoch,{op:"resume",id:chosen},options);
}
export async function recentRecovery(store,epoch,now=Date.now()){
 const state=fresh(await store.get(KEY),epoch);
 const p=state.plans.filter(p=>p.recoveryClaimed&&p.status==="completed"&&Number.isFinite(p.completedAt)&&p.completedAt<=now&&now-p.completedAt<60*60000).sort((a,b)=>b.completedAt-a.completedAt)[0];
 return p?{id:p.id,at:p.completedAt}:null;
}
export async function executePlanStep(env,s){
 if(!env.BATCOMPUTER_CORE)return null;
 if(s.kind==="local"){
  const rows=await env.MEMORY.get("alfred-organizer-v1","json");
  if(rows!==null&&!Array.isArray(rows))return null;
  const pending=(rows||[]).filter(x=>x?.kind==="task"&&!x.done);
  return pending.length+" pending test tasks verified"+(pending.length?": "+pending.slice(0,3).map(x=>String(x.title||"Untitled").slice(0,100)).join("; "):"");
 }
 if(s.kind==="journal"){
  if(!env.JOURNAL_STORE)return null;
  const r=await env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"journal-add",content:s.content})});
  const d=await r.json();
  return r.ok&&d.entry?.id&&d.entry.content===s.content?"test journal saved; receipt "+d.entry.id:null;
 }
 if(!Object.hasOwn(READS,s.kind))return null;
 const r=await liveRead(env,s.kind);
 if(!r.ok)return null;
 if(s.kind==="status")return r.data.online?"live service reported online":"live service reported offline";
 if(s.kind==="files"&&!r.data.synced)return null;
 const key={calendar:"entries",notes:"notes",files:"files",library:"files",archive:"entries"}[s.kind];
 return r.data[key].length+" records verified";
}
