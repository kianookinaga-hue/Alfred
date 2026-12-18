import { priorityBriefDecision } from "./priority-briefing.js";
import { fieldDecision } from "./field-assistance.js";
import { liveDecision } from "./live-awareness.js";
import { dedicatedRequested } from "./dedicated-model.js";
import { prioritizeTasks } from "./decision-core.js";
const PREFIX = "alfred-explicit-fact-v1:";
const clean = value => String(value ?? "").trim().replace(/\s+/g," ");
const labelOf = value => clean(value).toLowerCase();
const factKey = label => PREFIX + encodeURIComponent(label);
const format = value => clean(value).slice(0,500);
function day(now) {
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Pacific/Honolulu",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function dailyPlan(rows, now = new Date()) {
  if (!Array.isArray(rows)) throw new TypeError("Invalid organizer");
  const today = day(now);
  const tasks = prioritizeTasks(rows,now).filter(x=>!x.date||x.date<=today).slice(0,5);
  const appointments = rows.filter(x=>x && x.done===false && ["event","schedule"].includes(x.kind) && x.date===today && typeof x.title==="string" && x.title.trim()).map(x=>({title:format(x.title),time:/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time)?x.time:""})).sort((a,b)=>a.time.localeCompare(b.time));
  const times = new Map();
  for (const a of appointments) if(a.time) times.set(a.time,(times.get(a.time)||0)+1);
  return {today,tasks,appointments,conflicts:[...times].filter(([,n])=>n>1).map(([time])=>time)};
}
export function searchFacts(records, query) {
  const words = [...new Set(labelOf(query).split(/\s+/).filter(Boolean))];
  return records.filter(r=>r && typeof r.label==="string" && typeof r.value==="string").map(r=>({r,score:words.filter(w=>labelOf(r.label+" "+r.value).includes(w)).length})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.r.label.localeCompare(b.r.label)).slice(0,5).map(x=>x.r);
}
export async function extendedDecision(message, env, now = new Date()) {
  const priorityBrief = await priorityBriefDecision(message, env, now.getTime());
  if (priorityBrief !== null) return priorityBrief;
  const liveReply = await liveDecision(message, env, now.getTime());
  if (liveReply !== null) return liveReply;
  const fieldReply = await fieldDecision(message, env);
  if (fieldReply !== null) return fieldReply;
  const q = clean(message).replace(/^(?:hey )?alfred[,! ]+/i,"");
  const command = /^(remember|correct) fact ([^:]{1,80}):\s*(.{1,500})$/i.exec(q);
  const exact = /^(recall|forget) fact (.{1,80})$/i.exec(q);
  const search = /^search my saved facts for (.{1,100})$/i.exec(q);
  const plan = /^(?:plan my day|make my daily plan|give me my daily briefing)[.!?]?$/i.test(q);
  const diagnosis = /^(?:check your brain|check your intelligence|run your self diagnosis)[.!?]?$/i.test(q);
  if(!command&&!exact&&!search&&!plan&&!diagnosis) return null;
  try {
    const kv=env.MEMORY;
    if(command){
      const label=labelOf(command[2]), value=format(command[3]);
      if(!label||!value) return "A fact needs a label and a value.";
      await kv.put(factKey(label),JSON.stringify({label,value,updatedAt:now.toISOString()}));
      return "Saved your fact: "+label+".";
    }
    if(exact){
      const label=labelOf(exact[2]),key=factKey(label);
      if(exact[1].toLowerCase()==="forget"){
        await kv.delete(key);
        return "Removed that entry from my explicit fact store: "+label+". This does not erase earlier conversations.";
      }
      const entry=await kv.get(key,"json");
      return entry&&typeof entry.value==="string"?"Saved fact, "+label+": "+entry.value:"I have no saved fact under that label.";
    }
    if(search){
      const page=await kv.list({prefix:PREFIX,limit:50});
      const records=await Promise.all(page.keys.map(k=>kv.get(k.name,"json")));
      const matches=searchFacts(records,search[1]);
      return (matches.length?matches.map(x=>x.label+": "+x.value).join("; "):"No matching facts in the entries searched.")+(page.list_complete?"":" Search covered the first 50 stored entries only; use an exact label to retrieve another fact.");
    }
    if(plan){
      const p=dailyPlan((await kv.get("alfred-organizer-v1","json"))??[],now);
      const appointments=p.appointments.length?p.appointments.slice(0,10).map(a=>(a.time||"Time unspecified")+" "+a.title).join("; "):"None recorded.";
      const tasks=p.tasks.length?p.tasks.map((t,i)=>(i+1)+". "+t.title+" ("+t.reason+")").join(" "):"None due or unscheduled.";
      return "Your plan for "+p.today+" (Honolulu). Appointments: "+appointments+". Suggested task order: "+tasks+(p.conflicts.length?" Same-time appointment conflicts: "+p.conflicts.join(", ")+".":"")+" This is a suggested plan; I have not changed your schedule.";
    }
    await kv.get("alfred-state","json");
    const report=await kv.get("engineering:last-report","json");
    return "My independent decision engine and memory read are responding. "+(report?.at?"Last stored engineering report: "+report.at+"; "+(report.ok?"binding checks passed.":"review required."):"No saved engineering report.")+" General conversation provider configuration: "+(env.AI||env.GEMINI_API_KEY||dedicatedRequested(env)?"present, not live-tested.":"not detected.")+" Speech and external services have not been tested by this check.";
  } catch {
    return "I could not confirm that operation against my saved data. No success can be reported.";
  }
}

