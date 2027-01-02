export const QUEUE="voice-reminders-v1";
const DAY=86400000, OFFSET=36000000;
const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",dateStyle:"medium",timeStyle:"short"});
const words="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
export function timing(input,now){
 const s=input.toLowerCase().replace(/\b[a-z]+\b/g,w=>words.includes(w)?String(words.indexOf(w)):w)
   .replace(/\b(a|an) (?=second|minute|hour|day)/,"1 ").replace(/\b(noon|midnight)$/,w=>w==="noon"?"12 pm":"12 am");
 if(s==="now")return {at:now,interval:0};
 const d=s.match(/^(in|every) (\d{1,4}) (second|minute|hour|day)s?$/);
 if(d){
  const ms=Number(d[2])*({second:1000,minute:60000,hour:3600000,day:DAY})[d[3]];
  if(!ms||ms>365*DAY||(d[1]==="every"&&ms<60000))return null;
  return {at:now+ms,interval:d[1]==="every"?ms:0};
 }
 const m=s.match(/^(?:(today|tomorrow|daily|every day|(?:on )?\d{4}-\d\d-\d\d) )?at (\d\d?)(?::([0-5]\d))?\s*([ap]\.?m\.?)?$/);
 if(!m)return null;
 const [,day,h,min,ampm]=m;
 if(ampm?(+h<1||+h>12):(+h>23||(!min&&+h<13)))return null;
 const hour=ampm?+h%12+(ampm[0]==="p"?12:0):+h;
 let base=Math.floor((now-OFFSET)/DAY)*DAY;
 if(day==="tomorrow")base+=DAY;
 if(day?.includes("-")){
  const date=day.replace(/^on /,"");
  base=Date.parse(date+"T00:00:00Z");
  if(!Number.isFinite(base)||new Date(base).toISOString().slice(0,10)!==date)return null;
 }
 const interval=["daily","every day"].includes(day)?DAY:0;
 let at=base+OFFSET+hour*3600000+(+min||0)*60000;
 if(at<=now&&(!day||interval))at+=DAY;
 return at>now?{at,interval}:null;
}
export function parseReminder(raw,now=Date.now()){
 const s=raw.trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:(?:can|could|would|will) you )?(?:please )?/i,"").replace(/[.!?]+$/,"").replace(/\s+/g," ");
 if(/^(?:list|show)(?: my)? (?:voice |pending )?reminders$/i.test(s))return {op:"list"};
 const edit=s.match(/^(cancel|move|reschedule) reminder (?:number )?(\d+|[a-z]+)(?: (.+))?$/i);
 const invalid={error:"Please specify a time, for example tomorrow at nine AM, or in ten minutes. No changes made."};
 if(edit){
  const id=Number(edit[2])||words.indexOf(edit[2].toLowerCase());
  if(edit[1].toLowerCase()==="cancel")return edit[3]?invalid:{op:"cancel",id};
  const time=timing((edit[3]||"").replace(/^to /i,"").replace(/^(?=\d{1,2}(?:[: ]|[ap]))/i,"at "),now);
  return time?{op:"move",id,...time}:invalid;
 }
 const start=s.match(/^(?:remind me|notify me|send me a notification) (.+)$/i);
 if(!start)return null;
 const prefix=/^(?:now|in|every|daily|at|today|tomorrow|on) /i.test(start[1]);
 let title,time;
 if(prefix){
  const parts=start[1].split(/ (?:to|about|that) /i);
  time=timing(parts[0],now);
  if(time)title=start[1].slice(parts[0].length).replace(/^ (?:to|about|that) /i,"");
  if(!time)return invalid;
 }
 if(!time){
  const tail=start[1].match(/^(?:(?:to|about|that) )?(.+?) (now|(?:in|every|daily|at|today|tomorrow|on) .+)$/i);
  if(!tail)return /^remind me to /i.test(s)?null:invalid;
  title=tail[1];time=timing(tail[2],now);
  if(!time&&/^(?:in|on|at) [a-z]+ /i.test(tail[2])){
   const last=tail[2].match(/^(.+?) ((?:in|tomorrow|today|every|daily) .+)$/i);
   if(last){title+=" "+last[1];time=timing(last[2],now)}
  }
 }
 if(!time||!title||title.length>160)return invalid;
 return {op:"add",title,...time};
}

async function save(tx,q){
 await tx.put(QUEUE,q);
 if(q.rows.length)await tx.setAlarm(Math.min(...q.rows.map(r=>r.retryAt||r.at)));
 else await tx.deleteAlarm();
}
export async function change(store,cmd,epoch){
 return store.transaction(async tx=>{
  const q=await tx.get(QUEUE)||{serial:0,rows:[]};
  q.rows=q.rows.filter(r=>r.epoch===epoch);
  const describe=r=>"Reminder "+r.id+", "+r.title+", "+fmt.format(r.at)+" HST"+(r.interval?", repeating every "+r.interval/60000+" minutes":"");
  if(cmd.op==="list")return q.rows.map(describe).join(". ")||"No pending voice reminders.";
  let row=q.rows.find(r=>r.id===cmd.id);
  if(cmd.op==="add"){
   if(q.rows.length>=32)return "The reminder queue is full.";
   if(q.rows.some(r=>r.title===cmd.title&&Math.abs(r.at-cmd.at)<2000))return "That reminder is already queued.";
   row={id:++q.serial,title:cmd.title,epoch,...(cmd.messagesOnly?{messagesOnly:true}:{})};
   q.rows.push(row);
  }else if(!row)return "I couldn't find that reminder.";
  else if(row.lease)return "Delivery is in progress. Please check again shortly.";
  if(cmd.op==="cancel")q.rows=q.rows.filter(r=>r!==row);
  else Object.assign(row,{at:cmd.at,interval:cmd.interval,retryAt:0,attempts:0});
  await save(tx,q);
  return cmd.op==="cancel"?"Cancelled reminder "+row.id+".":"Queued. "+describe(row)+".";
 });
}

// Lease one occurrence across network I/O. Recover interrupted sends after a minute.
export async function dispatch(store,now,deliver){
 const job=await store.transaction(async tx=>{
  const q=await tx.get(QUEUE);
  if(!q)return;
  const row=q.rows.find(r=>(r.retryAt||r.at)<=now);
  if(row)Object.assign(row,{lease:crypto.randomUUID(),retryAt:now+60000});
  await save(tx,q);
  return row;
 });
 if(!job)return;
 const result=await deliver(job).catch(()=>"retry");
 await store.transaction(async tx=>{
  const q=await tx.get(QUEUE);
  const row=q.rows.find(r=>r.lease===job.lease);
  if(!row)return;
  delete row.lease;
  if(result==="retry"&&++row.attempts<3)row.retryAt=now+30000*row.attempts;
  else if(result!=="revoked"&&row.interval){
   row.at+=row.interval*(1+Math.floor((now-row.at)/row.interval));
   row.attempts=row.retryAt=0;
  }else q.rows=q.rows.filter(r=>r!==row);
  await save(tx,q);
 });
}
