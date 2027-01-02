import {timing,parseReminder} from "./reminders.js";
export const TEST_TEXT="Sir, our messages are coming through.";
const invalid={op:"invalid",reply:"Sir, please specify when to notify you, for example ‘send me a notification now’ or ‘send me a notification in ten minutes to check my schedule’. Nothing was sent or scheduled."};
export function notificationCommand(raw,now=Date.now()){
 const q=String(raw||"").trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:(?:can|could|would|will) you )?(?:please )?/i,"").replace(/[.!?]+$/,"").replace(/\s+/g," ").trim();
 if(/^(?:are you able to |do you know how to )?send (?:me )?(?:push )?notifications$/i.test(q))return {op:"help"};
 if(/^(?:test (?:my |the )?(?:push )?notifications?|send (?:me )?(?:a )?test (?:push )?notification(?: now)?)$/i.test(q))return {op:"send",text:TEST_TEXT};
 const m=q.match(/^(?:send (?:me (?:a |one )?|(?:a |one )?)(?:push )?notification(?: to (?:me|my (?:phone|iphone)))?|notify me)(?: (.*))?$/i);
 if(!m)return null;
 if(/^send (?:a |one )?(?:push )?notification to (?!me(?: |$)|my (?:phone|iphone)(?: |$))/i.test(q))return {op:"invalid",reply:"Sir, I can only send to your own registered Alfred Messages device. Nothing was sent or scheduled."};
 const tail=(m[1]||"").trim().replace(/(?:,? please)$/i,"").trim();
 if(!tail||/^(?:now|right now|test)$/i.test(tail))return {op:"send",text:TEST_TEXT};
 // Explicit quoted/unquoted message is saved in private chat; lock-screen text is fixed.
 const custom=tail.match(/^(?:now )?(?:saying|with (?:the )?(?:message|text)|that says)\s*[: ]\s*(.+)$/i);
 if(custom){let text=custom[1].trim().replace(/^["“](.+)["”]$/,"$1").trim();return text&&text.length<=160?{op:"send",text}:invalid;}
 const t=timing(tail,now);
 if(t&&tail.toLowerCase()!=="now")return {op:"schedule",command:{op:"add",title:"Sir, this is your scheduled reminder.",...t,messagesOnly:true}};
 const parsed=parseReminder("notify me "+tail,now);
 if(parsed?.op==="add"){
  if(parsed.at<=now&&!parsed.interval)return {op:"send",text:"Sir, a reminder: "+parsed.title};
  return {op:"schedule",command:{...parsed,messagesOnly:true}};
 }
 return invalid;
}
// Claim before outbound I/O. One explicit send per 30 seconds; provider uncertainty is never retried.
export async function claimNotification(store,epoch,now=Date.now()){
 return store.transaction(async tx=>{
  const last=await tx.get("v441-explicit-notification");
  if(last?.epoch===epoch&&now-last.at<30000)return null;
  const id=crypto.randomUUID();await tx.put("v441-explicit-notification",{epoch,at:now,id});return id;
 });
}
