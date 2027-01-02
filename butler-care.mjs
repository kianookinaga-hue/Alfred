import {initiativePreview} from "./independent-initiative.mjs";
import {timing} from "./reminders.js";
// Personal care is an opt-in scheduling service, never a clinical monitor.
const MIN=60000,DAY=86400000,OFFSET=36000000,KEY="v44-butler",MAX_CARE=12;
const templates={
 glucose:"Sir, a reminder to check your glucose according to your care plan. I cannot see your CGM readings.",
 pump:"Sir, please check your pump and alerts according to your care plan.",
 supplies:"Sir, please check that your diabetes supplies are ready.",
 meal:"Sir, this is your scheduled meal reminder. Follow your usual care plan.",
 hydration:"Sir, this is your scheduled hydration reminder.",
 medication:"Sir, this is your scheduled medication reminder. Follow your prescribed instructions.",
 wellness:"Sir, a moment for your scheduled wellbeing check-in.",
 appointment:"Sir, this is your scheduled healthcare appointment reminder."
};
const categories=Object.keys(templates);
const day=t=>new Date(t-OFFSET).toISOString().slice(0,10);
const minute=t=>{const d=new Date(t-OFFSET);return d.getUTCHours()*60+d.getUTCMinutes()};
const time=t=>{const m=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(t);return m?Number(m[1])*60+Number(m[2]):null};
const format=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
const stamp=t=>new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",dateStyle:"medium",timeStyle:"short"}).format(t)+" HST";
const fresh=(s,epoch)=>s?.epoch===epoch?s:{epoch,serial:0,receiptSerial:0,calendar:true,lead:30,quietStart:1260,quietEnd:480,care:[],occurrences:[]};
export function quiet(s,now){const m=minute(now);return s.quietStart===s.quietEnd?false:s.quietStart>s.quietEnd?m>=s.quietStart||m<s.quietEnd:m>=s.quietStart&&m<s.quietEnd;}
export function butlerIntent(raw,now=Date.now()){
 const q=String(raw||"").trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?/i,"").replace(/[.!?]+$/,"").trim().toLowerCase();
 if(/^(?:list|show)(?: my)? (?:care reminders|butler settings)$/.test(q)||q==="care settings")return {op:"list"};
 if(q==="care reminders off")return {op:"disable"};
 const add=q.match(/^care reminder (glucose|pump|supplies|meal|hydration|medication|wellness|appointment) (.+)$/);
 if(add){const t=timing(add[2],now);return t&&(!t.interval||t.interval===DAY)?{op:"add",category:add[1],...t}:{op:"invalid"}}
 const cancel=q.match(/^cancel care reminder (\d+)$/);if(cancel)return {op:"cancel",id:Number(cancel[1])};
 const ack=q.match(/^(?:care done|acknowledge care) (\d+)$/);if(ack)return {op:"ack",id:Number(ack[1])};
 const setting=q.match(/^(?:care )?calendar reminders? (on|off|15|30|60)(?: minutes before)?$/);
 if(setting)return {op:"calendar",value:setting[1]};
 const hours=q.match(/^care quiet hours (\d\d:\d\d) to (\d\d:\d\d)$/);
 if(hours){const start=time(hours[1]),end=time(hours[2]);return start!==null&&end!==null?{op:"quiet",start,end}:{op:"invalid"}}
 if(/^(?:care reminder|care done|cancel care reminder|care quiet hours|care calendar|calendar reminders?)\b/.test(q))return {op:"invalid"};
 return null;
}
export async function butlerCommand(store,epoch,cmd,now=Date.now()){
 return store.transaction(async tx=>{
  const s=fresh(await tx.get(KEY),epoch),save=()=>tx.put(KEY,s);
  if(cmd.op==="invalid")return "Sir, use ‘care reminder glucose daily at 08:00’, ‘care done 1’, ‘list care reminders’, or ‘care quiet hours 21:00 to 08:00’. No change was made.";
  if(cmd.op==="list"){
   const scheduled=s.care.map(r=>"Care reminder "+r.id+": "+r.category+", "+stamp(r.at)+(r.interval?" daily":"")).join("; ");
   const open=s.occurrences.filter(o=>o.kind==="care"&&!o.ack&&o.status==="accepted"&&now-o.at<DAY).map(o=>"care done "+o.receipt).join(", ");
   return "Sir, calendar reminders are "+(s.calendar?"on ("+s.lead+" minutes before)":"off")+". Quiet hours "+format(s.quietStart)+"–"+format(s.quietEnd)+" HST. "+(scheduled||"No scheduled personal care reminders.")+(open?". Awaiting acknowledgement: "+open+".":"");
  }
  if(cmd.op==="add"){
   if(!categories.includes(cmd.category)||!Number.isFinite(cmd.at)||cmd.at<now-MIN||![0,DAY].includes(cmd.interval))return "Invalid care schedule. Nothing changed.";
   if(s.care.length>=MAX_CARE)return "Care reminder limit reached, sir.";
   if(s.care.some(r=>r.category===cmd.category&&r.interval===cmd.interval&&Math.abs(r.at-cmd.at)<MIN))return "That care reminder is already scheduled, sir.";
   const row={id:++s.serial,category:cmd.category,at:cmd.at,interval:cmd.interval};s.care.push(row);await save();
   return "Scheduled care reminder "+row.id+" for "+row.category+" at "+stamp(row.at)+(row.interval?", daily":"")+". I'll send a private reminder during your allowed hours. This does not replace your medical device alerts.";
  }
  if(cmd.op==="cancel"||cmd.op==="disable"){
   const found=cmd.op==="disable"||s.care.some(r=>r.id===cmd.id)||s.occurrences.some(o=>o.kind==="care"&&o.scheduleId===cmd.id&&!o.ack);
   if(!found)return "I couldn't find that care reminder, sir.";
   s.care=s.care.filter(r=>cmd.op!=="disable"&&r.id!==cmd.id);
   for(const o of s.occurrences)if(o.kind==="care"&&(cmd.op==="disable"||o.scheduleId===cmd.id))o.ack=true;
   await save();return cmd.op==="disable"?"All personal care reminders and follow-ups are turned off, sir.":"Care reminder "+cmd.id+" cancelled, sir.";
  }
  if(cmd.op==="ack"){
   const o=s.occurrences.find(x=>x.kind==="care"&&x.receipt===cmd.id);
   if(!o)return "I couldn't verify that care check-in, sir. Please say ‘list care reminders’.";
   o.ack=true;await save();return "Acknowledged, sir. I won't follow up on that check-in. I have not verified a glucose reading or treatment.";
  }
  if(cmd.op==="calendar"){
   if(cmd.value==="off")s.calendar=false;else{s.calendar=true;if(["15","30","60"].includes(cmd.value))s.lead=Number(cmd.value)}
   await save();return "Calendar alerts "+(s.calendar?"enabled, "+s.lead+" minutes before timed events":"disabled")+", sir.";
  }
  if(cmd.op==="quiet"&&Number.isInteger(cmd.start)&&Number.isInteger(cmd.end)&&cmd.start>=0&&cmd.start<1440&&cmd.end>=0&&cmd.end<1440&&cmd.start!==cmd.end){
   s.quietStart=cmd.start;s.quietEnd=cmd.end;await save();return "Quiet hours saved, sir: "+format(s.quietStart)+" to "+format(s.quietEnd)+" HST.";
  }
  return "No change was made, sir.";
 });
}
function calendarCandidates(rows,s,now){
 if(!s.calendar||!Array.isArray(rows))return [];
 return rows.filter(r=>r&&!r.done&&["event","schedule"].includes(r.kind)&&typeof r.id==="string"&&r.id.length<=100&&typeof r.title==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&time(r.time)!==null)
 .map(r=>({r,at:Date.parse(r.date+"T"+r.time+":00-10:00")}))
 .filter(({r,at})=>Number.isFinite(at)&&day(at)===r.date&&at>now&&at-now<=s.lead*MIN)
 .sort((a,b)=>a.at-b.at).map(({r,at})=>({key:"calendar:"+r.id+":"+at,kind:"calendar",text:"Sir, your scheduled event “"+r.title.slice(0,200)+"” is at "+stamp(at)+"."}));
}
// Claim before network I/O, no blind retries after uncertain provider outcomes.
export async function claimButler(store,epoch,rows,now=Date.now(),windowMinutes=10){
 return store.transaction(async tx=>{
  const s=fresh(await tx.get(KEY),epoch);s.occurrences=s.occurrences.filter(o=>now-o.at<7*DAY).slice(-180);
  const candidates=[];
  for(const r of s.care){
   if(r.at>now)continue;
   const at=r.at+(r.interval?Math.floor((now-r.at)/r.interval)*r.interval:0);
   // Do not replay missed check-ins. A 10-minute window covers the five-minute scheduler.
   if(now-at<=Math.max(10,Math.min(20,windowMinutes))*MIN&&!quiet(s,now))candidates.push({key:"care:"+r.id+":"+at,kind:"care",scheduleId:r.id,text:templates[r.category],row:r,scheduledAt:at});
   else if(r.interval)r.at=at+r.interval;else r.expired=true;
  }
  if(!quiet(s,now)){
   candidates.push(...calendarCandidates(rows,s,now));
   for(const o of s.occurrences)if(o.kind==="care"&&!o.ack&&o.status==="accepted"&&!o.followed&&now-o.at>=30*MIN&&now-o.at<=90*MIN)candidates.push({key:"follow:"+o.key,kind:"follow",original:o, text:"Sir, just checking whether you saw your earlier personal care reminder. If you have, reply ‘care done "+o.receipt+"’. No reply is required."});
  }
  const claimed=[];
  for(const c of candidates){
   if(claimed.length>=4||s.occurrences.some(o=>o.key===c.key))continue;
   const o={key:c.key,kind:c.kind,scheduleId:c.scheduleId||null,at:now,status:"claimed"};
   if(c.kind==="care"){if(c.row.interval)c.row.at=c.scheduledAt+c.row.interval;else c.row.expired=true;o.receipt=++s.receiptSerial;c.text+=" Reply ‘care done "+o.receipt+"’ to acknowledge this reminder.";}
   if(c.original){c.original.followed=true;o.parent=c.original.key;}
   s.occurrences.push(o);claimed.push({key:o.key,kind:c.kind,text:c.text,receipt:o.receipt||null});
  }
  s.care=s.care.filter(r=>!r.expired);await tx.put(KEY,s);return claimed;
 });
}
export async function finishButler(store,epoch,key,accepted){
 return store.transaction(async tx=>{const s=fresh(await tx.get(KEY),epoch),o=s.occurrences.find(x=>x.key===key);if(o?.status==="claimed"){o.status=accepted?"accepted":"failed";await tx.put(KEY,s)}});
}

export async function butlerMayDeliver(store,epoch,key,now=Date.now()){
 const s=await store.get(KEY);if(s?.epoch!==epoch||quiet(s,now))return false;
 const o=s.occurrences.find(x=>x.key===key);
 return !!o&&o.status==="claimed"&&!o.ack&&(o.kind!=="calendar"||s.calendar)&&(o.kind!=="follow"||s.occurrences.some(p=>p.key===o.parent&&!p.ack));
}

// Lock-screen previews are human messages, never free-form private content.
export function messagePreview(tag,body){
 const initiative=initiativePreview(tag);if(initiative)return initiative;
 const safeProactive=["Sir, a recorded system check needs attention. Shall we review it?","Sir, I noticed overlapping entries in your saved calendar. Would you like to review them?","Sir, a new research report is ready for review.","Sir, there are saved task priorities to review. Shall we look at your plan?"];
 if(tag==="messages-proactive"&&safeProactive.includes(body))return body;
 if(tag.startsWith("butler-reminder-calendar-"))return "Sir, you have something coming up on your schedule.";
 if(tag.startsWith("butler-reminder-follow-"))return "Sir, did you see my earlier message?";
 if(tag.startsWith("butler-reminder-care-"))return "Sir, it's time for your scheduled check-in.";
 if(tag.startsWith("explicit-notification-test-"))return "Sir, our messages are coming through.";
 if(tag.startsWith("explicit-notification-message-"))return "Sir, may I have a moment of your time?";
 if(tag.startsWith("voice-reminder-"))return "Sir, it's time for your reminder.";
 if(tag==="test")return "Sir, our messages are coming through.";
 return "Sir, may I have a moment of your time?";
}
export async function butlerQuiet(store,epoch,now=Date.now()){return quiet(fresh(await store.get(KEY),epoch),now)}
