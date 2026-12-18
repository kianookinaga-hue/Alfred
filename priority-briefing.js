// Read-only, evidence-grounded priority brief. No provider or external action calls.
import { prioritizeTasks } from "./decision-core.js";
const MINUTE=60_000,HOUR=60*MINUTE;
function text(x){return typeof x==="string"?x.trim().replace(/\s+/g," ").slice(0,160):""}
function dateOf(now){return new Date(now-10*HOUR).toISOString().slice(0,10)}
function validDate(s){
 if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=Date.parse(s+"T00:00:00Z");return Number.isFinite(d)&&new Date(d).toISOString().slice(0,10)===s;
}
function at(date,time){
 if(!validDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time??""))return null;
 const n=Date.parse(date+"T"+time+":00-10:00");
 return Number.isFinite(n)?n:null;
}
export function priorityBriefIntent(input){
 const q=String(input??"").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/^(?:please |can you |could you )+/,"").replace(/[.!?]+$/,"").trim();
 return /^(?:what should i (?:focus on|do first|prioriti[sz]e) (?:today|right now|next)|what(?:'s| is) (?:my top priority|most important) (?:today|right now)|help me decide what (?:to do first|to focus on|is most important) (?:today|right now)|what (?:needs my attention|can wait) (?:today|right now)|give me (?:a |my )?priority brief(?:ing)?)$/.test(q);
}
export function buildPriorityBrief({rows,engineering,now=Date.now()}){
 if(!Number.isSafeInteger(now)||now<0)throw new TypeError("Invalid briefing time");
 const known=Array.isArray(rows), today=dateOf(now);
 const pending=known?rows.filter(x=>x?.done===false&&text(x.title)):[];
 const events=pending.filter(x=>["event","schedule"].includes(x.kind)).map(x=>({title:text(x.title),at:at(x.date,x.time),date:x.date})).filter(x=>x.at!==null&&x.at>=now&&x.at<now+24*HOUR).sort((a,b)=>a.at-b.at);
 const times=new Map();
 for(const e of events)times.set(e.at,[...(times.get(e.at)??[]),e]);
 const candidates=[];
 for(const [timestamp,group] of times){
  if(group.length>1)candidates.push({type:"calendar-conflict",rank:timestamp-now<=HOUR?0:2,at:timestamp,title:group.slice(0,3).map(x=>x.title).join(" / "),count:group.length,source:"saved calendar",reason:"same recorded start time"});
  else if(timestamp-now<=HOUR)candidates.push({type:"appointment",rank:1,at:timestamp,title:group[0].title,source:"saved calendar",reason:"scheduled within the next hour"});
 }
 const tasks=known?prioritizeTasks(rows,new Date(now)):[];
 for(const task of tasks){
  if(task.date&&task.date<=today){
   const due=at(task.date,task.time);
   candidates.push({type:"task",rank:3,at:due??Date.parse(task.date+"T23:59:00-10:00"),title:text(task.title),source:"saved task list",reason:due!==null&&due<now?"recorded deadline has passed":task.reason});
  }
 }
 const checkedAt=Date.parse(engineering?.at);
 const current=Number.isFinite(checkedAt)&&checkedAt<=now&&now-checkedAt<HOUR&&typeof engineering?.ok==="boolean";
 if(current&&!engineering.ok)candidates.push({type:"diagnostic",rank:4,at:checkedAt,title:"System check",source:"stored diagnostic report",reason:"recent check reported a failure"});
 const untimed=pending.filter(x=>(["event","schedule"].includes(x.kind)&&x.date===today&&at(x.date,x.time)===null));
 const incomplete=pending.filter(x=>(["task","event","schedule"].includes(x.kind)&&x.date&&(!validDate(x.date)||(x.time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)))));
 const ranked=candidates.sort((a,b)=>a.rank-b.rank||a.at-b.at);
 return {
  asOf:now,organizer:known?"read":"unavailable",diagnostic:current?(engineering.ok?"passed":"failed"):"unverified",
  priorities:ranked.slice(0,3), additionalPriorities:Math.max(0,ranked.length-3),
  nextAppointment:events[0]??null, untimedToday:untimed.length, incompleteRecords:incomplete.length,
  futureTasks:tasks.filter(x=>x.date&&x.date>today).length, undatedTasks:tasks.filter(x=>!x.date).length
 };
}
function when(at,now){const time=new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",hour:"numeric",minute:"2-digit",hour12:true}).format(at);return dateOf(at)===dateOf(now)?time:time+" on "+dateOf(at)}
export function describePriorityBrief(b){
 const clauses=[];
 if(b.organizer==="unavailable")clauses.push("I could not read your saved organizer, so I cannot reliably rank your day.");
 else if(b.priorities.length){
  const format=p=>p.type==="calendar-conflict"?`${p.title} share a recorded start time at ${when(p.at,b.asOf)}${p.count>3?" (and other entries)":""}; review the conflict`:
    p.type==="appointment"?`prepare for ${p.title} at ${when(p.at,b.asOf)}`:
    p.type==="task"?`review ${p.title} (${p.reason})`:"review the recent failed system check";
  clauses.push("Based on your saved records, I'd "+format(b.priorities[0])+" first.");
  if(b.priorities.length>1)clauses.push("Then "+b.priorities.slice(1).map(format).join("; ")+".");
  if(b.additionalPriorities)clauses.push(`${b.additionalPriorities} more recorded items also need review.`);
 }else clauses.push("I found no immediate dated priorities in your saved organizer.");
 if(b.organizer==="read"){
  if(b.nextAppointment&&!b.priorities.some(x=>["appointment","calendar-conflict"].includes(x.type)&&x.at===b.nextAppointment.at))clauses.push(`Your next timed appointment is ${b.nextAppointment.title} at ${when(b.nextAppointment.at,b.asOf)} Honolulu time.`);
  if(b.untimedToday)clauses.push(`${b.untimedToday} appointment(s) today lack a valid start time; check them before assuming you're free.`);
  if(b.incompleteRecords)clauses.push("Some saved records have invalid dates or times; verify them manually.");
  if(b.futureTasks||b.undatedTasks)clauses.push(`${b.futureTasks} later-dated and ${b.undatedTasks} undated task(s) remain; I cannot judge their importance from deadlines alone.`);
 }
 if(b.diagnostic==="unverified")clauses.push("I have no fresh verified system-check result.");
 else if(b.diagnostic==="failed"&&(b.organizer!=="read"||!b.priorities.some(x=>x.type==="diagnostic")))clauses.push("A recent stored system check also reported a failure.");
 clauses.push("This is a suggested order from recorded information, not live surroundings; I have not changed anything.");
 return clauses.join(" ");
}
export async function priorityBriefDecision(message,env,now=Date.now()){
 if(!priorityBriefIntent(message))return null;
 // Independent reads keep a diagnostic failure separate from organizer availability.
 const read=async key=>{try{return await env.MEMORY.get(key,"json")}catch{return undefined}};
 const [rows,engineering]=await Promise.all([read("alfred-organizer-v1"),read("engineering:last-report")]);
 return describePriorityBrief(buildPriorityBrief({rows,engineering,now}));
}
