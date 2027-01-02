// V36: explicit commands only; all handlers operate on the current test workspace.
// The production service binding is intentionally never passed to this executor.
const rows=x=>Array.isArray(x)?x:null;
const exact=(a,b)=>typeof a==="string"&&a.trim().toLowerCase()===b.trim().toLowerCase();
const clean=s=>s.trim().replace(/^["“]|["”]$/g,"");
export function activeIntent(input){
 const q=String(input||"").trim().replace(/^(?:hey[, ]+)?alfred[, ]+/i,"").replace(/^(?:please |can you |could you |would you )+/i,"").trim();
 if(!q||/^["'\x60]/.test(q)||/^(?:how |what if |don't |do not |never )/i.test(q))return null;
 const command=q.replace(/[.!?]+$/,"").trim();
 // Refuse explicitly production-targeted mutations before legacy or model routing.
 if(/^(?:add|create|save|mark|complete|reopen|rename|reschedule|edit|update|append|replace|remove|delete|cancel|open|launch|send|share|publish|close|start|stop|run|execute|apply|rotate|flip|resize|crop|set|change)\b/i.test(q)&&/\b(?:production|live)\s+(?:batcomputer|bat ?calendar|workspace|journal|organizer|desktop|app|system|task|note|file)\b|\b(?:on|in|to|from|against)\s+(?:the\s+)?(?:production|live)\b/i.test(q))return {kind:"blocked"};
 if(/^(?:check|show|report|list)\s+(?:my\s+|the\s+)?(?:last (?:desktop |batcomputer )?(?:launch|command)|desktop command|batcomputer command) status$/i.test(command))return {kind:"launch-status"};
 if(/^(?:list|show(?: me)?|read|check)\s+(?:my\s+|the\s+)?(?:test|local)\s+(?:bat ?calendar|calendar|organizer|tasks)$/i.test(command))return {kind:"list",tasks:/tasks$/i.test(command)};
 let m=command.match(/^(complete|reopen|mark complete)\s+(?:my |the )?(?:test |local )?(?:bat ?calendar )?task\s+(.{1,200})$/i);
 if(m)return {kind:"task-state",done:m[1].toLowerCase()!=="reopen",title:clean(m[2])};
 m=command.match(/^mark\s+(?:my |the )?(?:test |local )?task\s+(.{1,200})\s+as\s+(complete|incomplete)$/i);
 if(m)return {kind:"task-state",done:m[2].toLowerCase()==="complete",title:clean(m[1])};
 m=command.match(/^(?:add|create)\s+(?:a |an |new )?(?:test |local )?(?:bat ?calendar )?(event|appointment|task)\s+(?:called |named )?(.{1,200})\s+on\s+(\d{4}-\d{2}-\d{2})(?:\s+at\s+([01]\d|2[0-3]):([0-5]\d))?$/i);
 if(m)return {kind:"entry",entry:{kind:m[1].toLowerCase()==="task"?"task":"event",title:clean(m[2]),date:m[3],time:m[4]?m[4]+":"+m[5]:""}};
 m=command.match(/^(?:add|create)\s+(?:a |new )?(?:test |local )?bat ?calendar task\s+(?:called |named )?(.{1,200})$/i);
 if(m&&!/\b(?:tomorrow|today|due|next|at \d|on \d)\b/i.test(m[1]))return {kind:"entry",entry:{kind:"task",title:clean(m[1]),date:"",time:""}};
 m=q.match(/^(?:edit|update|replace)\s+(?:my |the )?(?:test |local )?journal entry\s+(?:containing\s+)?(.{1,200}?)\s+(?:with|to read|to say)\s+([\s\S]{1,8000})$/i);
 if(m)return {kind:"journal-edit",query:clean(m[1]),mode:"replace",content:m[2].trim()};
 m=q.match(/^append\s+([\s\S]{1,8000}?)\s+to\s+(?:my |the )?(?:test |local )?journal entry\s+(?:containing\s+)?(.{1,200})$/i);
 if(m)return {kind:"journal-edit",query:clean(m[2]),mode:"append",content:m[1].trim()};
 if(/^(?:do you|can you) (?:control|manage|operate) (?:everything|(?:the |my )?batcomputer|(?:the |my )?apps)$/i.test(command))return {kind:"capabilities"};
 return null;
}
export const LAST_LAUNCH="batcomputer-last-launch-v36";
export function launchReceipt(command,state,now=Date.now()){
 if(!command||typeof command.id!=="string"||!Number.isFinite(command.created))return null;
 const fresh=Number.isFinite(state?.updated)&&state.updated>=command.created&&state.updated<=now&&now-state.updated<120000;
 return {id:command.id,app:command.app,created:command.created,at:now,state:fresh&&Array.isArray(state.openApps)&&state.openApps.includes(command.app)?"observed-open":"acknowledged-unverified"};
}
export function describeLaunch(receipt,now=Date.now()){
 if(!receipt)return "No desktop launch request has been recorded in this test workspace, sir.";
 const label=String(receipt.app);
 if(receipt.state==="observed-open")return "The connected test desktop acknowledged "+label+" and reported it open. That was the last verified snapshot, not a guarantee it remains open.";
 if(receipt.state==="acknowledged-unverified")return "The test desktop acknowledged "+label+", but opening was not verified.";
 return now-receipt.created>=120000?"The "+label+" request expired without verified opening.":"The "+label+" launch is queued, not yet confirmed.";
}
export async function executeActive(intent,local){
 const reply=reply=>({handled:true,reply});
 if(intent.kind==="blocked")return reply("Production writes and launches are disabled in this test deployment, sir. Nothing was changed.");
 try{
  if(intent.kind==="launch-status")return reply(describeLaunch(await local.lastLaunch()));
  if(intent.kind==="list"){
   const entries=rows(await local.list());
   if(!entries)return reply("The test organizer could not be verified.");
   const active=entries.filter(x=>x&&!x.done&&(!intent.tasks||x.kind==="task"));
   return reply("Test BatCalendar: "+(active.slice(0,20).map(x=>x.title+(x.date?" on "+x.date:"")+(x.time?" at "+x.time:"")).join("; ")||"nothing pending")+".");
  }
  if(intent.kind==="task-state"){
   const entries=rows(await local.list());if(!entries)return reply("Test organizer unavailable. Nothing was changed.");
   const matches=entries.filter(x=>x?.kind==="task"&&exact(x.title,intent.title));
   if(matches.length!==1)return reply("Please specify one exact, unique test task title. Nothing was changed.");
   const item=matches[0];
   if(item.done===intent.done)return reply(item.title+" is already "+(intent.done?"complete":"pending")+" in the test organizer.");
   const r=await local.setTask(item.id,intent.done);
   return reply(r?.entry?.id===item.id&&r.entry.done===intent.done?"Marked "+item.title+" "+(intent.done?"complete":"pending")+" in the test organizer.":r?.error||"Task update was not confirmed.");
  }
  if(intent.kind==="entry"){
   const x=intent.entry,d=x.date?new Date(x.date+"T00:00:00Z"):null;
   if(d&&(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x.date))return reply("Invalid date. Nothing was changed.");
   const r=await local.add(x);
   return reply(r?.entry?.id&&r.entry.title===x.title?"Saved "+r.entry.title+" in the test BatCalendar.":r?.error||"Calendar entry not confirmed.");
  }
  if(intent.kind==="journal-edit"){
   const r=await local.editJournal(intent);
   return reply(r?.entry?.id?"Saved the test journal edit. The previous content was retained.":r?.error||"Journal edit not confirmed.");
  }
 }catch{return reply("I could not confirm the test workspace operation, sir.");}
 return null;
}
