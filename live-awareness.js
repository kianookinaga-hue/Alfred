// Read-only live awareness. No provider calls, location tracking, or external actions.
const HOUR=3600000;
function clean(x){return typeof x==="string"?x.trim().replace(/\s+/g," ").slice(0,160):""}
function timeOf(x){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(x?.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x?.time))return NaN;
 const t=Date.parse(x.date+"T"+x.time+":00-10:00");
 if(!Number.isFinite(t)||new Date(t-10*HOUR).toISOString().slice(0,16)!==x.date+"T"+x.time)return NaN;
 return t;
}
export function liveSnapshot(rows,engineering,now=Date.now()){
 if(!Array.isArray(rows)||!Number.isFinite(now))throw new TypeError("Invalid live data");
 const today=new Date(now-10*HOUR).toISOString().slice(0,10);
 // One pass, no arrays or sorting for a minimum and a count.
 let upcoming=null,dueTasks=0;
 for(const x of rows){
  if(x?.done!==false)continue;
  const title=clean(x.title);if(!title)continue;
  if(x.kind==="task"){if(/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&x.date<=today)dueTasks++;}
  else if(x.kind==="event"||x.kind==="schedule"){
   const at=timeOf(x);
   if(at>=now&&at<now+24*HOUR&&(!upcoming||at<upcoming.at))upcoming={title,at};
  }
 }
 const checkedAt=Date.parse(engineering?.at);
 const diagnostic=Number.isFinite(checkedAt)&&now>=checkedAt&&now-checkedAt<HOUR&&typeof engineering.ok==="boolean"?(engineering.ok?"passed":"review-required"):"unavailable";
 return {upcoming,dueTasks,diagnostic};
}
export function liveIntent(input){
 const q=String(input??"").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/^(?:please |can you |could you )+/,"").replace(/[.!?]+$/,"").trim();
 return /^(?:give me (?:a |an |my )?(?:live |quick |current |status )?(?:update|briefing)|what (?:do i need|should i) (?:to )?know (?:right )?now|what(?:'s| is) (?:coming up|next) on my (?:calendar|schedule)|anything (?:i should know|coming up)|bring me up to speed|catch me up on my day)$/.test(q);
}
export function describeLive(s,now){
 const parts=[];
 if(s.upcoming){const minutes=Math.ceil((s.upcoming.at-now)/60000);
 const when=minutes<=0?"now":minutes<60?"in "+minutes+" minutes":"at "+new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",hour:"numeric",minute:"2-digit"}).format(s.upcoming.at);
 parts.push("Your next saved appointment is "+s.upcoming.title+", "+when+".");}
 else parts.push("There are no timed appointments recorded in the next 24 hours.");
 parts.push(s.dueTasks===0?"No dated tasks are due today or overdue.":s.dueTasks+" saved "+(s.dueTasks===1?"task is":"tasks are")+" due today or overdue.");
 if(s.diagnostic==="review-required")parts.push("A recent stored system check needs attention.");
 else if(s.diagnostic==="passed")parts.push("The latest stored binding check passed.");
 else parts.push("I do not have a recent system check.");
 return parts.join(" ")+" This is from your saved data, not live surroundings.";
}
export async function liveDecision(input,env,now=Date.now()){
 if(!liveIntent(input))return null;
 try{
 const [rows,engineering]=await Promise.all([env.MEMORY.get("alfred-organizer-v1","json"),env.MEMORY.get("engineering:last-report","json").catch(()=>null)]);
 if(rows==null)return "I have no saved organizer data to brief you on yet.";
 return describeLive(liveSnapshot(rows,engineering,now),now);
 }catch{return "I could not retrieve your saved organizer. I cannot give a reliable update right now.";}
}
// Automatic foreground hint: never includes private titles or invokes paid speech.
export function liveHint(s,now){
 if(s.upcoming&&s.upcoming.at-now<=HOUR)return "An appointment is coming up. Ask me for an update.";
 if(s.diagnostic==="review-required")return "A recent system check needs attention. Ask me for an update.";
 if(s.dueTasks)return "You have due tasks. Ask me for an update.";
 return null;
}
export async function readLiveHint(env,now=Date.now()){
 try{const [rows,engineering]=await Promise.all([env.MEMORY.get("alfred-organizer-v1","json"),env.MEMORY.get("engineering:last-report","json").catch(()=>null)]);
 if(rows==null)return null;
 return liveHint(liveSnapshot(rows,engineering,now),now);}catch{return null}
}
