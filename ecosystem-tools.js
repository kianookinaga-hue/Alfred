// V35: deterministic, authenticated workspace routing. Production service reads are
// deliberately allowlisted. Never send user text, cookies, bearer tokens or writes.
const rows=x=>Array.isArray(x)?x:[];
export const DESKTOP_APPS=new Set(["files","browser","terminal","notes","media","monitor","settings","wayne","alfred"]);
const aliases={"file explorer":"files",files:"files",browser:"browser",terminal:"terminal",notes:"notes",notepad:"notes","media player":"media",media:"media","system monitor":"monitor",monitor:"monitor",settings:"settings",wayne:"wayne",alfred:"alfred"};
const companionNames={"batcalendar":"batcalendar","bat calendar":"batcalendar","batvision":"batvision","bat vision":"batvision","batcomms":"batcomms","bat comms":"batcomms","batnav":"batnav","bat nav":"batnav","batgarage":"batgarage","bat garage":"batgarage","honolulu project":"honolulu","drifter log":"honolulu","bat tracker":"battracker","battracker":"battracker","batphone":"batphone","bat phone":"batphone"};
const normalize=input=>String(input||"").trim().replace(/^(?:hey[, ]+)?alfred[, .]+/i,"").replace(/^(?:please |can you |could you |would you )+/i,"").replace(/[?!\.]+$/,"").trim();
export function desktopSnapshot(state,now=Date.now()){
 const synced=Number.isFinite(state?.updated)&&state.updated>0&&state.updated<=now;
 const online=synced&&now-state.updated<120000;
 return {online,lastSync:synced?state.updated:null,openApps:online?rows(state.openApps).filter(x=>DESKTOP_APPS.has(x)):[],build:synced&&typeof state.build==="string"?state.build:null};
}
const REMOTE_READS=Object.freeze({
 status:["/api/batcomputer",{action:"status"}],
 notes:["/api/batcomputer",{action:"notes"}],
 files:["/api/batcomputer",{action:"files"}],
 calendar:["/api/organizer",{action:"list"}],
 journal:["/api/batcomputer",{action:"journal-list"}],
 archive:["/internal/honolulu-archive",{action:"honolulu-list",limit:5}],
 library:["/api/shared-library",null]
});
export async function liveRead(env,kind){
 if(!env.BATCOMPUTER_CORE||!Object.hasOwn(REMOTE_READS,kind))return {ok:false};
 const [path,body]=REMOTE_READS[kind];
 try{
  const res=await env.BATCOMPUTER_CORE.fetch(new Request("https://batcomputer.internal"+path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(2500)}:{method:"GET",signal:AbortSignal.timeout(2500)}));
  if(!res.ok)return {ok:false};
  const data=await res.json();
  if(!data||typeof data!=="object"||Array.isArray(data)||data.error)return {ok:false};
  const key={notes:"notes",files:"files",calendar:"entries",journal:"entries",archive:"entries",library:"files"}[kind];
  if(key&&!Array.isArray(data[key]))return {ok:false};
  if(kind==="status"&&(typeof data.online!=="boolean"||!Object.hasOwn(data,"lastSync")))return {ok:false};
  return {ok:true,data};
 }catch{return {ok:false};}
}
export async function ecosystemStatus(env,clock){
 const now=clock??Date.now();
 let state=null,storage=false;
 const [local,remote]=await Promise.all([
  (async()=>{try{if(env.MEMORY){state=await env.MEMORY.get("batcomputer-bridge-status-v1","json");storage=true;}}catch{}return desktopSnapshot(state,now);})(),
  liveRead(env,"status")
 ]);
 const live=remote.ok&&typeof remote.data.online==="boolean"&&Object.hasOwn(remote.data,"lastSync");
 const liveDesktop=live?desktopSnapshot({updated:remote.data.lastSync,openApps:remote.data.openApps,build:remote.data.build},clock??Date.now()):null;
 return {scope:"current Alfred deployment",sharedStorage:storage,desktop:local,liveBridge:{configured:!!env.BATCOMPUTER_CORE,reachable:!!live,desktop:liveDesktop},
  tools:{calendar:storage,notes:storage,files:storage,journal:storage,profileMemory:storage,notifications:!!env.PUSH_CENTER,desktopLaunch:storage&&local.online,naturalToolModel:!!(env.GEMINI_API_KEY||env.BATCOMPUTER_CORE&&env.AI),activeControl:!!env.BATCOMPUTER_CORE&&storage,productionWrites:false},
  standaloneApps:{batcalendar:live?"live organizer read-only; test writes isolated":"same-deployment calendar available",batcomms:"no direct connector",batvision:"explicitly shared files only",batnav:"no direct connector",batgarage:"no direct connector",honolulu:live?"published archive read-only":"same-deployment archive only"}};
}
export function ecosystemIntent(input){
 const q=normalize(input),lower=q.toLowerCase();
 if(!q||/^["'`]/.test(q)||/\b(?:how (?:do|can|would|should) (?:i|we)|how to|what if|hypothetically|do not|don't|never)\b/i.test(q))return null;
 // Natural, read-only requests use the actual connector, never a model.
 // High-precision conversational read-only fast paths; no inference or writes.
 if(/^(?:tell me |show me |find out )?(?:which|what) (?:of )?(?:my |the )?(?:apps|applications) (?:are|remain) (?:connected|linked|reachable)$/.test(lower))return {kind:"app-review"};
 if(/^(?:tell me |show me )?(?:whether|if) (?:my |the )?bat ?computer is (?:online|connected|reachable)$/.test(lower))return {kind:"capabilities"};

 if(/^(?:review|check|inspect|show(?: me)?|list) (?:my |the |your )?(?:connected )?(?:apps|applications|app connections|companion apps)$/.test(lower))return {kind:"app-review"};
 if(/^(?:check|inspect|review|show(?: me)?) (?:my |the |live )?bat ?computer$/.test(lower)||/^how(?:'s| is) (?:my |the )?bat ?computer(?: doing)?$/.test(lower))return {kind:"capabilities"};
 if(/^(?:who are you|what are you|are you (?:just )?(?:a )?(?:conversational (?:ai|assistant)|chatbot)|what (?:can you do|tools do you (?:have|support))|(?:what|which) (?:apps|applications|systems|tools)(?: can you access| are (?:you )?connected to| do you have access to)?|(?:do you have|have you got|have you|are you connected|access|connectivity|connection)(?: access)? (?:to|with) (?:my |the )?(?:batcomputer|apps|applications|systems)(?: and (?:my |the )?(?:apps|applications))?|(?:check |show |list )?(?:my |the )?(?:batcomputer|app network|ecosystem) (?:status|connections|capabilities))$/i.test(q))return {kind:"capabilities"};
 if(/^(?:check|show(?: me)?|tell me|report|what(?:'s| is)|is|are)\b/i.test(q)&&/\b(?:batcomputer|desktop)\b/i.test(q)&&/\b(?:status|online|offline|connected|connection|connectivity|access|open apps|applications|heartbeat)\b/i.test(q)&&! /\b(?:files|notes|calendar|journal|tasks)\b/i.test(q))return {kind:"capabilities"};
 // Explicit source selection only; unqualified workspace commands stay in the
 // current deployment. Remote data never becomes model instructions.
 const read=lower.match(/^(?:read|list|show(?: me)?|check|review) (?:my |the )?(?:live |production )?batcomputer (notes|files|calendar|tasks|journal|shared library)$/);
 if(read)return {kind:"live-read",source:({tasks:"calendar","shared library":"library"})[read[1]]||read[1]};
 if(/^(?:read|list|show(?: me)?|check|review) (?:my |the )?(?:live |production )?bat ?calendar(?: (?:schedule|tasks|entries))?$/.test(lower))return {kind:"live-read",source:"calendar"};
 if(/^(?:list|read|show(?: me)?|check|review) (?:my |the )?(?:live |published )?(?:honolulu project|drifter log)(?: entries| archive)?$/.test(lower))return {kind:"live-read",source:"archive"};
 if(/^(?:list|read|show(?: me)?|check) (?:my |the )?(?:live |shared )?bat ?vision (?:shared )?(?:files|captures)$/.test(lower))return {kind:"live-read",source:"library"};
 const c=lower.match(/^(?:access|connect to|are you connected to|do you have access to|check|open|launch|what about|can you access) (?:my |the )?(.+)$/);
 if(c&&Object.hasOwn(companionNames,c[1]))return {kind:"companion",app:companionNames[c[1]],verify:! /^(?:open|launch) /i.test(lower)};
 if(/^(?:open|launch)\s+(?:the |my )?(.+?)(?: on (?:the |my )?batcomputer)?$/i.test(q)){
  const app=lower.match(/^(?:open|launch)\s+(?:the |my )?(.+?)(?: on (?:the |my )?batcomputer)?$/)?.[1];
  if(Object.hasOwn(aliases,app))return {kind:"open",app:aliases[app]};
  if(app==="calendar")return {kind:"calendar-link"};
  if(/batcomputer/.test(lower))return {kind:"unsupported-launch"};
 }
 const task=q.match(/^(?:add|create|save)\s+(?:a |an |new |my )?task(?:\s+(?:called|named|titled))?\s*[: ]\s*(.{1,200})$/i);
 if(task){
  const title=task[1].trim();
  if(/\b(?:today|tomorrow|next|due|at \d|on \d|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(title))return {kind:"clarify-task"};
  return {kind:"task",title};
 }
 if(/^(?:add|save|record|log)\s+(?:a |an |new )?(?:journal entry|entry in (?:my |the )?journal)\s*:\s*(.{1,8000})$/is.test(q))return {kind:"journal-add",content:q.slice(q.indexOf(":")+1).trim()};
 if(/^(?:read|list|show(?: me)?|review)\s+(?:my |the )?(?:journal|journal entries)$/i.test(q))return {kind:"journal-list"};
 return null;
}
export function describeEcosystem(s){
 const d=s.liveBridge?.reachable?s.liveBridge.desktop:s.desktop;
 const scope=s.liveBridge?.reachable?"Live Batcomputer":"This deployment's Batcomputer";
 const desktop=d.online?scope+" heartbeat is current"+(d.openApps.length?", with "+d.openApps.join(", ")+" open":"")+".":d.lastSync?scope+" heartbeat is stale; live desktop activity is not confirmed.":"No "+scope.toLowerCase()+" heartbeat is available.";
 return "I'm Alfred, your personal assistant, not merely a chat interface, sir. "+(s.sharedStorage?"I can work with this deployment's calendar, tasks, notes, file library, journal and saved memory. ":"I couldn't verify this deployment's storage. ")+desktop+" "+(s.liveBridge?.reachable?"The live Batcomputer service is reachable for read-only workspace queries. Test writes and launch requests stay isolated. I can manage exact test tasks, calendar entries and journal edits, and check whether a queued desktop launch was acknowledged. ":s.liveBridge?.configured?"The configured live Batcomputer service could not be verified. ":"Separate deployments do not automatically share data. ")+"BatCalendar, published Drifter Log entries and explicitly shared BatVision files use workspace services. BatComms, BatNav and BatGarage have no direct connector for their private app data.";
}
export async function describeLiveRead(env,kind){
 const result=await liveRead(env,kind);
 if(!result.ok)return "I could not verify access to the live Batcomputer workspace, sir. Nothing was changed.";
 const data=result.data;
 const keys={notes:"notes",files:"files",calendar:"entries",journal:"entries",archive:"entries",library:"files"};
 const values=data[keys[kind]];
 if(!Array.isArray(values))return "The live service did not return a valid workspace response, sir.";
 const clean=x=>typeof x==="string"?x.slice(0,300):"";
 const fmt={notes:x=>clean(x.title),files:x=>clean(x.name),calendar:x=>clean(x.title)+(x.date?" on "+clean(x.date):"")+(x.time?" at "+clean(x.time):""),journal:x=>clean(x.content),archive:x=>clean(x.title),library:x=>clean(x.name)}[kind];
 const list=values.filter(x=>x&&typeof x==="object"&&(kind!=="calendar"||!x.done)).slice(0,10).map(fmt).filter(Boolean);
 const title={notes:"Saved note titles",files:"Last synchronized desktop filenames",calendar:"Pending organizer entries",journal:"Saved journal entries",archive:"Published Honolulu Project entries",library:"Explicitly shared file names"}[kind];
 if(kind==="files"&&!data.synced)return "The live Batcomputer has not synchronized its desktop file list, sir.";
 return title+" in the live workspace: "+(list.length?list.join("; "):"none returned")+". No data was changed."+ (kind==="files"?" Desktop file contents are not available through this listing.":"");
}

// Resolve only known, existing service-binding endpoints. No production mutations.
export async function verifyCompanion(env,app){
 const source={batcalendar:"calendar",batvision:"library",honolulu:"archive"}[app];
 if(!source)return null;
 return describeLiveRead(env,source);
}

// Verify each companion's actual read contract independently. A failed service
// never prevents an honest report on the remaining integrations.
export async function reviewEcosystem(env){
 const [s,calendar,library,archive]=await Promise.all([ecosystemStatus(env),liveRead(env,"calendar"),liveRead(env,"library"),liveRead(env,"archive")]);
 const desktop=s.liveBridge.reachable?(s.liveBridge.desktop.online?"live heartbeat confirmed":s.liveBridge.desktop.lastSync?"live service reachable; desktop heartbeat is stale":"live service reachable; no desktop heartbeat"):"live service not verified";
 const status=(r,key,description)=>r.ok?"verified "+description+" ("+r.data[key].length+" returned)":"read access could not be verified";
 return "Sir, I checked the available workspace connections. Batcomputer: "+desktop+". BatCalendar: "+status(calendar,"entries","read-only organizer")+". BatVision: "+status(library,"files","explicitly shared files")+". Drifter Log: "+status(archive,"entries","published archive")+". BatComms, BatNav and BatGarage have no direct private-data connector. No data was changed.";
}
