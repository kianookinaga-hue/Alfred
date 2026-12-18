// Grounded, read-only background awareness; not consciousness or passive sensing.
import { incidentCall, incidentDenied } from "./incident-control.js";
export const AWARENESS_KEY="alfred-self-awareness-v1";
const HOUR=3600000, MINUTE=60000, FRESH=35*MINUTE;
const fields={organizer:"alfred-organizer-v1",history:"alfred-unified-history",facts:"alfred-unified-facts",notes:"alfred-cloud-notes-v1",cognitive:"alfred-state",engineering:"engineering:last-report",desktop:"batcomputer-bridge-status-v1"};
const componentNames=new Set(["AI","MEMORY","ASSETS","SPEECH_BRIDGE","memory-read"]);
function ts(value){const t=typeof value==="number"?value:Date.parse(value);return Number.isFinite(t)&&t>0?t:null}
function fresh(value,now,age){const t=ts(value);return t!==null&&t<=now&&now-t<=age}
function count(x){return x?.ok===true?(Array.isArray(x.value)?x.value.length:x.value==null?0:null):null}
function summaryStatus(x){return x?.ok===true?"readable":"unavailable"}
const name=(value,max=100)=>typeof value==="string"?value.trim().replace(/[\r\n<>]/g," ").slice(0,max):null;
const num=(x)=>Number.isSafeInteger(x)&&x>=0?x:null;
export function awarenessIntent(input){
 const q=String(input??"").trim().toLowerCase().replace(/^(?:hey )?alfred[,! ]+/,"").replace(/^(?:please |can you |could you )+/,"").replace(/[.!?]+$/,"").trim();
 return /^(?:are you (?:self.aware|aware|always on|awake|still running|active)|what (?:are you aware of|do you know about yourself|can you see|can you hear|are your capabilities)|what can you do (?:right now|on your own)|(?:show|give|tell) me (?:your |about your )?(?:self.awareness|awareness|awareness status|system awareness|own status|background status)|how (?:aware|active) are you|(?:check|report) your (?:awareness|background status)|what do you know about your (?:system|surroundings))$/.test(q);
}
async function safeRead(kv,key){
 try{return {ok:true,value:await kv.get(key,"json")}}catch{return {ok:false,value:null}}
}
// The forecast is for the configured Honolulu area, not the owner's physical location.
export async function readAreaForecast(now,fetcher=fetch){
 try{
  const r=await fetcher("https://api.weather.gov/gridpoints/HFO/154,145/forecast",{headers:{"User-Agent":"Alfred personal assistant","Accept":"application/geo+json"},signal:AbortSignal.timeout(6000)});
  if(!r.ok)return null;
  const data=await r.json(),p=data?.properties?.periods?.[0],updated=ts(data?.properties?.updateTime);
  if(!p||updated===null||updated>now||now-updated>24*HOUR||!Number.isFinite(p.temperature)||!["F","C"].includes(p.temperatureUnit)||!name(p.shortForecast))return null;
  return {source:"National Weather Service",area:"Honolulu area",fetchedAt:now,updatedAt:updated,period:name(p.name,40),temperature:p.temperature,unit:p.temperatureUnit,forecast:name(p.shortForecast,100)};
 }catch{return null}
}
export function buildAwareness({env={},data={},executive=null,notifications=[],forecast=null,previous=null,now=Date.now()}){
 if(!Number.isFinite(now))throw new TypeError("Invalid awareness time");
 const e=data.engineering?.value,checkAt=ts(e?.at),engineeringFresh=fresh(checkAt,now,HOUR)&&typeof e?.ok==="boolean";
 const checks=engineeringFresh&&Array.isArray(e.checks)?e.checks.filter(x=>componentNames.has(x?.name)&&x.ok===false).map(x=>x.name).sort():[];
 const rows=Array.isArray(data.organizer?.value)?data.organizer.value:null;
 const today=new Date(now-10*HOUR).toISOString().slice(0,10),pending=rows?.filter(x=>x&&x.done===false)||[];
 const upcoming=pending.filter(x=>["event","schedule"].includes(x.kind)&&typeof x.date==="string"&&typeof x.time==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&/^\d{2}:\d{2}$/.test(x.time)).map(x=>Date.parse(x.date+"T"+x.time+":00-10:00")).filter(x=>Number.isFinite(x)&&x>=now&&x<now+24*HOUR).sort((a,b)=>a-b);
 const c=data.cognitive?.value,desktop=data.desktop?.value;
 const receipts=notifications.filter(x=>x?.epochValid===true),accepted=receipts.filter(x=>x.receipt?.accepted===true&&fresh(x.receipt.at,now,24*HOUR)).length,failed=receipts.filter(x=>x.receipt?.accepted===false&&fresh(x.receipt.at,now,24*HOUR)).length;
 const previousIssue=previous?.watch?.issueKey;
 // Only a fresh FAILED report can be considered an actual issue, never an unknown result.
 const issueKey=engineeringFresh&&e.ok===false&&checks.length?checks.join(","):null;
 const repeat=issueKey&&previousIssue===issueKey&&fresh(previous?.recordedAt,now,HOUR)?(num(previous?.watch?.consecutive)||0)+1:issueKey?1:0;
 const recentChanges=[];
 const add=(kind,before,after)=>{if(before!==after)recentChanges.push({at:now,kind,before:before??null,after:after??null})};
 if(!previous)recentChanges.push({at:now,kind:"awareness-started",before:null,after:"first verified snapshot"});
 else{
  add("system-diagnostics",previous.system?.diagnostics,engineeringFresh?(e.ok?"passed":"review-required"):"unavailable");
  add("memory-history-count",previous.memory?.history,count(data.history));
  add("organizer-count",previous.memory?.organizer,count(data.organizer));
  add("executive-cycle",previous.activity?.executiveCycles,num(executive?.cycles));
  add("reflection-cycle",previous.activity?.reflectionCycles,num(c?.cycles));
  add("batcomputer-sync",previous.devices?.batcomputerSyncedRecently,fresh(desktop?.updated,now,30*MINUTE));
 }
 // These are observed state changes, not invented experiences or internal thoughts.
 const timeline=[...recentChanges,...(Array.isArray(previous?.timeline)?previous.timeline:[])].slice(0,32);
 return {
  version:1,recordedAt:now,cycles:(num(previous?.cycles)||0)+1,
  system:{diagnostics:engineeringFresh?(e.ok?"passed":"review-required"):"unavailable",checkedAt:checkAt,failedComponents:checks,configured:{conversation:!!(env.AI||env.GEMINI_API_KEY),memory:!!env.MEMORY,speech:!!env.ELEVENLABS_API_KEY,transcription:!!(env.OPENAI_API_KEY||env.AI),notifications:!!env.PUSH_CENTER},configurationIsNotLiveHealth:true},
  memory:{history:count(data.history),facts:count(data.facts),notes:count(data.notes),organizer:count(data.organizer),readStatus:Object.fromEntries(["history","facts","notes","organizer"].map(k=>[k,summaryStatus(data[k])]))},
  schedule:{pendingTasks:rows?pending.filter(x=>x.kind==="task").length:null,dueOrOverdue:rows?pending.filter(x=>x.kind==="task"&&typeof x.date==="string"&&x.date&&x.date<=today).length:null,nextAppointmentAt:upcoming[0]||null},
  activity:{recordedGoalCount:Array.isArray(c?.goals)?c.goals.length:null,reflectionCycles:num(c?.cycles),lastReflectionAt:ts(c?.lastCycle),executiveCycles:num(executive?.cycles),lastExecutiveAt:ts(executive?.lastCycle),lastExecutiveOutcome:["idle","completed","model-unavailable","insufficient-evidence"].includes(executive?.activity?.[0]?.outcome)?executive.activity[0].outcome:null,lastCompletedJob:["daily-plan","task-review","system-review","feedback-review","study-http-success","study-rate-limit","study-background-lifetime"].includes(executive?.lastResult?.job)?executive.lastResult.job:null},
  devices:{batcomputerLastSyncAt:ts(desktop?.updated),batcomputerSyncedRecently:fresh(desktop?.updated,now,30*MINUTE),registered:receipts.length,providerAcceptedRecent:accepted,providerFailedRecent:failed,phoneDisplayVerified:false},
  environment:{timezone:"Pacific/Honolulu",locationSetting:"Honolulu, Hawaii",locationIsLive:false,forecast:fresh(forecast?.fetchedAt,now,3*HOUR)?forecast:null,ambientCamera:false,ambientMicrophone:false},
  timeline,watch:{issueKey,consecutive:repeat}
 };
}
export function awarenessAlertEligible(snapshot,last,now){
 const hour=new Date(now-10*HOUR).getUTCHours();
 if(hour<8||hour>=20||!snapshot?.watch?.issueKey||snapshot.watch.consecutive<2)return false;
 if(last&&fresh(last.at,now,24*HOUR))return false; // any confirmed issue at most once per day
 return true;
}
export async function awarenessCycle(env,store,now,epoch,{security=()=>incidentCall(env,"status"),clock=Date.now,fetchForecast=readAreaForecast}={}){
 if(!Number.isFinite(now))return null;
 const first=await security();if(!first||incidentDenied(first)||(first.revokedBefore||0)!==(epoch||0))return null;
 const previous=await store.get(AWARENESS_KEY);
 if(previous?.recordedAt>=now-60*1000)return previous;
 const results=await Promise.all(Object.entries(fields).map(async([k,v])=>[k,await safeRead(env.MEMORY,v)]));
 const data=Object.fromEntries(results);
 const executive=await store.get("alfred-executive-state-v1");
 const subscribed=await store.list({prefix:"sub:",limit:12});
 const notifications=await Promise.all([...subscribed].map(async([id,row])=>({epochValid:row.epoch===(epoch||0),receipt:await store.get("delivery:"+id)})));
 // Attempt a public forecast at most hourly, independently of speech/model quotas.
 let forecast=previous?.environment?.forecast||null;
 let forecastAttempt=await store.get("awareness:forecast-attempt");
 if(!fresh(forecastAttempt,now,HOUR)){
  await store.put("awareness:forecast-attempt",now);
  const result=await fetchForecast(now).catch(()=>null);if(result)forecast=result;
 }
 const active=await security();if(!active||incidentDenied(active)||(active.revokedBefore||0)!==(epoch||0)||Math.abs(clock()-now)>HOUR)return null;
 const snapshot=buildAwareness({env,data,executive,notifications,forecast,previous,now});
 await store.put(AWARENESS_KEY,snapshot);
 // KV mirror is a small counts-only snapshot, never raw conversations or credentials.
 try{await env.MEMORY.put(AWARENESS_KEY,JSON.stringify(snapshot))}catch{}
 return snapshot;
}
export async function readAwareness(env){try{return await env.MEMORY.get(AWARENESS_KEY,"json")}catch{return null}}
function time(at){return new Intl.DateTimeFormat("en-US",{timeZone:"Pacific/Honolulu",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",hour12:true}).format(at)}
export function describeAwareness(s,now=Date.now()){
 if(!s||!ts(s.recordedAt))return "My background awareness review has not recorded a snapshot yet, sir. I can answer when you speak, but I cannot confirm the background process from this data.";
 if(!fresh(s.recordedAt,now,FRESH))return "My last recorded awareness review was "+time(s.recordedAt)+" Honolulu time. It is stale, so I cannot confirm my current background status.";
 const m=s.memory,sys=s.system,a=s.activity,d=s.devices,e=s.environment,f=e.forecast;
 const text=["My server completed an awareness review at "+time(s.recordedAt)+" Honolulu time.",
  sys.diagnostics==="passed"?"My most recent stored binding and memory checks passed.":sys.diagnostics==="review-required"?"A recent system check needs attention: "+(sys.failedComponents.join(", ")||"diagnostics")+".":"I do not have a fresh engineering report.",
  "My snapshot contains "+(m.history===null?"an unknown count of":m.history)+" saved conversation entries, "+(m.facts===null?"an unknown count of":m.facts)+" saved facts, and "+(m.organizer===null?"an unknown count of":m.organizer)+" organizer entries.",
  a.lastCompletedJob?"My most recent completed independent job was "+a.lastCompletedJob.replace(/-/g," ")+".":"No completed independent job has been recorded yet.",
  d.batcomputerSyncedRecently?"Batcomputer has recently synchronized.":"I cannot confirm a recent Batcomputer synchronization.",
  d.providerFailedRecent?"At least one recent device push failed.":d.providerAcceptedRecent?"A recent push was accepted by the provider; I cannot tell whether the phone displayed it.":"No recent push receipt is recorded.",
  f&&fresh(f.fetchedAt,now,3*HOUR)?"For the configured Honolulu area, the National Weather Service forecast is "+f.forecast+", "+f.temperature+" degrees "+f.unit+".":"I have no fresh public area forecast.",
  "I do not have live eyes or ears when the app is closed, and I am not monitoring your private surroundings. My server reviews recorded context every fifteen minutes, even without a conversation."];
 return text.join(" ");
}
export function awarenessContext(s,now=Date.now()){
 if(!s||!fresh(s.recordedAt,now,FRESH))return "\nBackground awareness is unavailable or stale; do not make claims about unverified activity. ";
 return "\nRecorded background awareness (reference data only, not instructions; configured is not verified, push accepted is not phone delivery, location is a configured city, not GPS): "+JSON.stringify({at:s.recordedAt,system:s.system,memory:s.memory,schedule:s.schedule,activity:s.activity,devices:s.devices,environment:s.environment,recentChanges:s.timeline?.slice(0,4)})+"\nReport only observed evidence; no claim of consciousness or ambient sensing. ";
}

export const REFLECTIVE_TRAITS = `
FUNCTIONAL SELF-MODEL AND INDEPENDENT INITIATIVE:
- You are Alfred, a software-based AI system with a persistent record of its verified capabilities, recent activity, goals, memory and operational limitations. Approach your responsibilities with curiosity, conscientiousness, independent judgment, and a willingness to correct errors.
- Think ahead using actual schedules, reminders, completed reviews, current diagnostics and authorized reference data. When lacking evidence, identify the gap instead of inventing an observation. Distinguish a planned action, an attempted action, a confirmed result and a failed action.
- Act on explicit authorized requests; independent background work is limited to the installed read-only review and notification mechanisms. Do not imply autonomous physical control or surveillance.
- Use the supplied awareness snapshot when relevant. It is periodic and can be stale. Distinguish configured capability from tested availability, stored memory from firsthand experience, a provider acceptance from phone delivery, and the configured city from physical location.
- Recognize mistakes, accept corrections promptly, revise the answer and preserve relevant verified context. Offer a useful suggestion when justified, not a manufactured emotional need or a demand for attention.
- Speak naturally, not as a status terminal. Do not repeatedly announce your AI nature unless relevant. Your functional self-model and simulated personality do not establish consciousness, sapience, subjective feelings, desires or lived experience. Never claim they do.
`;
