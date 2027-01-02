// Private, bounded, atomic message ledger. Never rerun an uncertain request.
const KEY="v42-messages", MAX=200, LEASE=120000;
const validId=id=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);
export const validText=t=>typeof t==="string"&&!!t.trim()&&t.length<=2000;
const fresh=(s,epoch)=>s?.epoch===epoch?s:{epoch,rows:[],pending:null};
const trim=s=>{s.rows=s.rows.slice(-MAX);while(s.rows.length>2&&new TextEncoder().encode(JSON.stringify(s)).length>90000)s.rows.shift();return s};
export async function messageOperation(store,b,now=Date.now()){
 return store.transaction(async tx=>{
  const s=fresh(await tx.get(KEY),b.epoch);
  if(s.pending&&now-s.pending.at>LEASE){const row=s.rows.find(x=>x.id===s.pending.id);if(row)row.state="uncertain";s.pending=null;await tx.put(KEY,s);}
  if(b.action==="messages-list")return {rows:s.rows,pending:!!s.pending};
  if(!validId(b.id))return {error:"Invalid message ID",status:400};
  const existing=s.rows.find(x=>x.id===b.id);
  if(b.action==="messages-begin"){
   if(!validText(b.text))return {error:"Invalid message",status:400};
   if(existing)return {duplicate:true,rows:s.rows,pending:!!s.pending};
   if(s.pending)return {error:"Alfred is already replying",status:409};
   s.rows.push({id:b.id,role:"user",text:b.text.trim(),at:now,state:"received"});
   s.pending={id:b.id,at:now};await tx.put(KEY,trim(s));return {claimed:true,previous:s.rows.at(-2)||null};
  }
  if(b.action==="messages-finish"){
   if(s.pending?.id!==b.id||!existing)return {error:"Reply no longer pending",status:409};
   s.pending=null;
   if(typeof b.reply==="string"&&b.reply.trim()){
    existing.state="read";s.rows.push({id:crypto.randomUUID(),role:"assistant",text:b.reply.slice(0,8000),at:now});
   }else existing.state="uncertain";
   await tx.put(KEY,trim(s));return {rows:s.rows,pending:false};
  }
  return {error:"Unknown action",status:400};
 });
}
// Deterministic, fresh evidence only. No model, sensor, or production action.
export function proactiveCandidate(view,now,excluded=[]){
 const u=view?.unified, e=u?.evidence;
 if(!u?.current||u.paused||!Number.isFinite(u.at)||now-u.at>900000||u.at>now)return null;
 const local=new Date(now-36000000),hour=local.getUTCHours();
 if(hour<8||hour>=21)return null;
 const day=local.toISOString().slice(0,10);
 if(!excluded.includes(day+":diagnostics")&&e?.diagnostics?.status==="review-required")return {key:day+":diagnostics",text:"Sir, a recorded system check needs attention. Shall we review it?"};
 if(!excluded.includes(day+":conflicts")&&e?.organizer?.status==="recorded"&&e.organizer.conflicts>0)return {key:day+":conflicts",text:"Sir, I noticed overlapping entries in your saved calendar. Would you like to review them?"};
 const report=view.research?.reports?.[0];
 if(report&&!excluded.includes(day+":research:"+String(report.id).slice(0,80))&&Number.isFinite(report.at)&&report.at<=now&&now-report.at<1800000)return {key:day+":research:"+String(report.id).slice(0,80),text:"Sir, a new research report is ready for review."};
 if(!excluded.includes(day+":tasks")&&e?.organizer?.status==="recorded"&&e.organizer.tasks>0)return {key:day+":tasks",text:"Sir, there are saved task priorities to review. Shall we look at your plan?"};
 return null;
}
export async function reserveProactive(store,epoch,candidate,now){
 if(!candidate)return false;
 return store.transaction(async tx=>{
  const day=candidate.key.slice(0,10),prev=await tx.get("v42-proactive");
  const s=prev?.epoch===epoch&&prev.day===day?prev:{epoch,day,keys:[],last:0};
  if(s.keys.includes(candidate.key)||s.keys.length>=4||now-s.last<45*60000)return false;
  s.keys.push(candidate.key);s.last=now;await tx.put("v42-proactive",s);return true;
 });
}
export async function appendProactive(store,epoch,text,now=Date.now(),id=crypto.randomUUID()){
 return store.transaction(async tx=>{const s=fresh(await tx.get(KEY),epoch);if(s.rows.some(x=>x.id===id))return;s.rows.push({id,role:"assistant",text,at:now,kind:"proactive"});await tx.put(KEY,trim(s));});
}
