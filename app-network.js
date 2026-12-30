// A fixed, owner-only directory of the current Batcomputer ecosystem.
// It never accepts remote URLs, forwards credentials, polls devices, or reads private conversations.
const origin=id=>"https://"+id+".kianookinaga.workers.dev";
const app=(id,label,url,connection,description,aliases,check=null)=>Object.freeze({id,label,url,connection,description,aliases:Object.freeze(aliases),check});
export const NETWORK_APPS=Object.freeze([
 app("batcomputer-os","Batcomputer OS",origin("batcomputer-os")+"/","Shared Alfred core","Desktop tools, shared workspace, notifications, and authenticated Alfred service.",["batcomputer","batcomputer os"],"desktop"),
 app("alfred","Alfred",origin("alfred")+"/","Central assistant","Voice, reasoning, calendar, shared notes and archive.",["alfred"]),
 app("batcalendar","BatCalendar",origin("batcalendar")+"/","Shared organizer","Uses Alfred's existing organizer. App sign-in remains required.",["batcalendar","bat calendar"],"calendar"),
 app("batvision","BatVision",origin("batvision")+"/","Confirmed file transfers","Use the existing confirm-import action to share selected captures. No background camera access.",["batvision","bat vision"],"library"),
 app("honolulu-project","Honolulu Project",origin("honolulu-project")+"/","Published archive","Read explicitly published Drifter Log entries; unpublished drafts remain local.",["honolulu project","drifter log","batlog"],"journal"),
 app("batnav","BatNav",origin("batnav")+"/","Batcomputer sign-in","Navigation stays in the app. No location is retrieved or monitored by this hub.",["batnav","bat nav"]),
 app("batgarage","BatGarage",origin("batgarage")+"/","Batcomputer sign-in and Alfred chat","Use the app's existing Alfred connection. Vehicle and maintenance data are not automatically synced.",["batgarage","bat garage","batcycle"]),
 app("batcomms","BatComms",origin("batcomms")+"/","Private app — link only","Separate authenticated chat. Messages, encryption keys, contacts and notifications are not read or sent by Alfred.",["batcomms","bat comms","bat messages"]),
 app("alfred-speech-core","Alfred Speech Core",origin("alfred")+"/?speechcore=1","Private speech relay","Open the existing authenticated speech-core controls; no audio is transferred by this hub.",["alfred speech core","speech core"]),
 app("bat-tracker","BatTracker",null,"Not verified as deployed","Repository exists, but no active BatTracker Worker was found. No live access is claimed.",["battracker","bat tracker"])
]);
const appMap=new Map(NETWORK_APPS.map(a=>[a.id,a]));
export function appNetworkIntent(text){
 if(typeof text!=="string"||text.length>200)return null;
 const q=text.trim().toLowerCase().replace(/^(?:hey\s+)?alfred[,\s]+/,"").replace(/^please\s+/,"").replace(/[.!?]+$/,"").trim();
 if(/^(?:check (?:my |the )?app connections|app network status|which apps are connected|what apps are connected|list connected apps|show connected apps)$/.test(q))return {kind:"status"};
 const m=/^(?:open|launch) (?:the )?(.+)$/.exec(q);
 if(!m)return null;
 if(["app network","batcomputer network","connected apps"].includes(m[1]))return {kind:"hub"};
 // Existing desktop window commands are left untouched.
 const a=NETWORK_APPS.find(x=>x.id!=="alfred"&&x.aliases.includes(m[1]));
 return a?{kind:"app",id:a.id}:null;
}
async function checked(fn){
 try{return await fn();}catch{return {state:"unavailable"};}
}
const available=count=>({state:"available",count});
export async function appNetworkSnapshot(env,now=Date.now()){
 const [desktop,calendar,library,journal]=await Promise.all([
  checked(async()=>{
   if(!env.MEMORY)return {state:"unavailable"};
   const status=await env.MEMORY.get("batcomputer-bridge-status-v1","json");
   if(!Number.isFinite(status?.updated)||status.updated<=0||status.updated>now)return {state:"not-confirmed",lastSync:null};
   return {state:now-status.updated<120000?"recent":"stale",lastSync:status.updated};
  }),
  checked(async()=>{
   if(!env.MEMORY)return {state:"unavailable"};
   const rows=(await env.MEMORY.get("alfred-organizer-v1","json"))??[];
   if(!Array.isArray(rows))return {state:"unavailable"};
   return available(rows.length);
  }),
  checked(async()=>{
   if(!env.MEMORY||typeof env.MEMORY.list!=="function")return {state:"unavailable"};
   const result=await env.MEMORY.list({prefix:"shared-library:file:",limit:100});
   if(!Array.isArray(result?.keys)||result.list_complete===false)return {state:"unavailable"};
   return available(result.keys.filter(k=>k.metadata).length);
  }),
  checked(async()=>{
   if(!env.JOURNAL_STORE)return {state:"unavailable"};
   const res=await env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"honolulu-list",query:"",limit:1})
   });
   if(!res.ok)return {state:"unavailable"};
   const data=await res.json();
   return Number.isSafeInteger(data.total)&&data.total>=0?available(data.total):{state:"unavailable"};
  })
 ]);
 return {schema:1,checkedAt:now,checks:{desktop,calendar,library,journal},apps:NETWORK_APPS.map(({aliases,...a})=>({...a}))};
}
export async function appNetworkReply(text,env){
 const intent=appNetworkIntent(text);
 if(!intent)return null;
 if(intent.kind==="status"){
  const {checks}=await appNetworkSnapshot(env);
  const label=k=>checks[k].state==="available"?"available":"not verified";
  const desktop=checks.desktop.state==="recent"?"recently synchronized":checks.desktop.state==="stale"?"last synchronization is stale":"not confirmed";
  return {handled:true,reply:"Batcomputer display synchronization is "+desktop+", sir. The shared calendar is "+label("calendar")+", the shared file library is "+label("library")+", and the published journal archive is "+label("journal")+". Other apps retain their own login and permissions; their live activity is not verified. Open App Network to review them.",launchPath:"/app-network.html"};
 }
 if(intent.kind==="hub")return {handled:true,reply:"App Network is ready to open, sir. Select the link on screen.",launchPath:"/app-network.html"};
 const a=appMap.get(intent.id);
 if(!a?.url)return {handled:true,reply:a.label+" has no verified live deployment, sir. No application was opened.",launchPath:"/app-network.html?app="+a.id};
 return {handled:true,reply:"I've prepared the "+a.label+" link, sir. Select it on screen or in App Network. Its existing sign-in stays in place.",launchPath:"/app-network.html?app="+a.id};
}
const escaped=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
function checkLabel(a,c){
 if(!a.check)return "Live activity not checked";
 const d=c[a.check];
 if(a.check==="desktop")return d.state==="recent"?"Recent desktop sync":d.state==="stale"?"Previous sync is stale":"Desktop sync not confirmed";
 return d.state==="available"?(a.check==="library"?"Shared library reachable · "+d.count+" files":a.check==="journal"?"Published archive reachable · "+d.count+" entries":"Shared organizer reachable · "+d.count+" entries"):"Shared service not verified";
}
export async function appNetworkResponse(request,env,{json=false}={}){
 if(request.method!=="GET")return Response.json({error:"Method not allowed"},{status:405,headers});
 const snapshot=await appNetworkSnapshot(env);
 if(json)return Response.json(snapshot,{headers});
 const target=new URL(request.url).searchParams.get("app");
 // A query parameter can only select a fixed catalog row; it never becomes a destination.
 const sorted=[...snapshot.apps].sort((a,b)=>Number(b.id===target)-Number(a.id===target));
 const rows=sorted.map(a=>'<article'+(a.id===target?' class="selected"':'')+'><div><h2>'+escaped(a.label)+'</h2><p class="mode">'+escaped(a.connection)+'</p><p>'+escaped(a.description)+'</p><small>'+escaped(checkLabel(a,snapshot.checks))+'</small></div>'+(a.url?'<a class="open" href="'+escaped(a.url)+'" rel="noreferrer">Open</a>':'<span>Unavailable</span>')+'</article>').join("");
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>App Network</title><style>html{color-scheme:dark}body{margin:0;background:#111315;color:#e4e5e6;font:16px system-ui}main{max-width:780px;padding:22px;margin:auto}a{color:inherit}header{display:flex;align-items:center;justify-content:space-between;gap:10px}h1{font-size:25px;margin:18px 0 8px}p{color:#bfc2c7;line-height:1.5;margin:6px 0}article{display:flex;gap:18px;align-items:center;justify-content:space-between;border:1px solid #3e4247;background:#1d2023;margin:10px 0;padding:16px;border-radius:6px}article.selected{border:2px solid #b56c6d}h2{font-size:18px;margin:0}.mode{font-size:13px;color:#d9b0b0}small{color:#aab2b8}.open{display:grid;place-items:center;min-width:68px;min-height:44px;padding:0 8px;background:#522d30;border:1px solid #9a5357;border-radius:4px;text-decoration:none;font-weight:600}a:focus-visible{outline:2px solid #fff;outline-offset:2px}</style><main><header><a href="/">Back</a><a href="/app-network.html">Refresh</a></header><h1>App Network</h1><p>Shared service checks are performed on this request. App access stays within its existing login; an available shared store is not proof of live app activity.</p>'+rows+'</main></html>';
 return new Response(html,{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
}
