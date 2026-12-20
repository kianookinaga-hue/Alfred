// Local evidence-based foreground initiative. Uses only existing conversation
// records and an explicit quiet deadline; never copies a private topic into
// unsolicited speech, invents a memory, or invokes a tool/inference provider.
const SECOND=1000,MINUTE=60*SECOND;
export const QUIET_RETURN_MS=30*MINUTE;
function entryTime(entry,now){
 const at=typeof entry?.timestamp==="string"?Date.parse(entry.timestamp):NaN;
 return Number.isFinite(at)&&at<=now&&at>0?at:null;
}
const recent=(entry,now,age)=>{const at=entryTime(entry,now);return at!==null&&now-at<=age;};
const closeIntent=text=>/^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:good ?night|good ?bye|stay quiet|be quiet|stop talking|leave me alone|don't (?:talk|speak|ask)(?: for now)?|do not (?:talk|speak|ask)(?: for now)?|i(?:'ll| will) talk to you later)(?:[, ]+(?:alfred|please|sir))?[.!? ]*$/i.test(String(text||"").trim());
export function planOpening({history,quietUntil=0,now=Date.now()}={}){
 const turns=(Array.isArray(history)?history.slice(-12):[]).filter(x=>x&&["user","assistant"].includes(x.role)&&typeof x.content==="string"&&x.content.trim()&&entryTime(x,now)!==null);
 const owner=turns.findLast(x=>x.role==="user");
 const last=turns.at(-1);
 // Explicit, expiring quiet overrides every proactive opening and event.
 if((Number.isFinite(quietUntil)&&quietUntil>now&&quietUntil<=now+QUIET_RETURN_MS)||(recent(owner,now,QUIET_RETURN_MS)&&closeIntent(owner.content)))
  return {kind:"quiet",reason:"recent-owner-quiet"};
 // A completed spoken greeting or answer proves we were just conversing.
 // Do not repeat it merely because the app's audio session was interrupted.
 if(last?.role==="assistant"&&last.voiceDelivered===true&&recent(last,now,last.initiativeKind==="opening"?90*SECOND:20*SECOND))
  return {kind:"silent",reason:"recent-delivered-speech"};
 const conversational=turns.filter(x=>!x.initiativeKind);
 const user=conversational.findLast(x=>x.role==="user");
 const tail=conversational.at(-1);
 if(!user||!recent(user,now,30*MINUTE))return {kind:"greet",reason:"no-fresh-exchange"};
 if(tail===user||(tail?.role==="assistant"&&(tail.voiceDelivered===false||(tail.voiceDelivered===true&&/\?\s*$/.test(tail.content)))))
  return {kind:"resume",reason:tail===user?"unanswered-turn":tail.voiceDelivered===false?"delivery-unconfirmed":"open-question",text:"Welcome back, sir. Would you like to pick up where we left off?"};
 return {kind:"available",reason:"recent-completed-or-uncertain-exchange",text:"Welcome back, sir. I'm ready when you need me."};
}
// Mark only the exact, most recent assistant message after confirmed playback.
// Older, interrupted, or mismatched replies are never retroactively confirmed.
export function markDelivered(history,reply){
 const last=Array.isArray(history)?history.at(-1):null;
 if(last?.role!=="assistant"||last.content!==reply||last.voiceDelivered!==false)return false;
 last.voiceDelivered=true;return true;
}
