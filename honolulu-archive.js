// Explicitly published Honolulu Project snapshots, isolated from Alfred's ordinary journal.
const json=(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
const validId=id=>typeof id==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(id);
const validDate=s=>typeof s==="string"&&s.length<=40&&Number.isFinite(Date.parse(s));
export function validHonoluluEntry(e){
 return !!e&&validId(e.id)&&typeof e.title==="string"&&e.title.length<=120&&typeof e.body==="string"&&e.body.trim().length>0&&e.body.length<=30000&&validDate(e.createdAt)&&validDate(e.updatedAt);
}
export function honoluluReadIntent(input){
 const s=String(input||"").trim();
 if(!/\b(?:honolulu project|drifter log)\b/i.test(s)||/\b(?:delete|remove|write|save|edit|update|publish|send|upload|share|create)\b/i.test(s))return null;
 if(!/\b(?:read|list|show|search|find|review|access|see|retrieve|what|tell|recall)\b/i.test(s))return null;
 const match=s.match(/\b(?:about|containing|matching|for)\s+(.+)$/i);
 return {query:match?match[1].replace(/[.!?]+$/,"").slice(0,200):"",latest:/\b(?:latest|last|most recent)\b/i.test(s)};
}
export async function readHonolulu(env,intent){
 try{
  if(!env.JOURNAL_STORE)throw Error("unavailable");
  const r=await env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"honolulu-list",query:intent.query,limit:intent.latest?1:5})});
  if(!r.ok)throw Error("unavailable");
  const data=await r.json();if(!Array.isArray(data.entries))throw Error("invalid archive");
  return {handled:true,reply:data.entries.length?data.entries.map(e=>new Date(e.createdAt).toLocaleString("en-US",{timeZone:"Pacific/Honolulu",dateStyle:"long",timeStyle:"short"})+" HST — "+(e.title||"Untitled entry")+"\n"+e.body.slice(0,3500)+(e.body.length>3500?"\n[Excerpt; open the archive for the complete entry.]":"")).join("\n\n"):"There are no matching shared Honolulu Project entries. Publish saved entries from the journal to make them available here."};
 }catch{return {handled:true,reply:"I could not access the Honolulu Project archive. No retrieval was confirmed."};}
}
export function honoluluArchive(storage,body){
 const sql=storage.sql;
 sql.exec("CREATE TABLE IF NOT EXISTS honolulu_archive (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision TEXT NOT NULL)");
 if(body.action==="honolulu-list"){
  const q=typeof body.query==="string"?body.query.toLowerCase().slice(0,200):"";
  const limit=Number.isInteger(body.limit)?Math.max(1,Math.min(50,body.limit)):50;
  const offset=Number.isInteger(body.offset)?Math.max(0,Math.min(500,body.offset)):0;
  const rows=sql.exec("SELECT id,title,body,createdAt,updatedAt,revision FROM honolulu_archive ORDER BY createdAt DESC,id").toArray().filter(e=>!q||(e.title+" "+e.body).toLowerCase().includes(q));
  return json({entries:rows.slice(offset,offset+limit),total:rows.length});
 }
 if(body.action==="honolulu-publish"){
  const e=body.entry;if(!validHonoluluEntry(e))return json({error:"Invalid journal entry"},400);
  return storage.transactionSync(()=>{
   const old=sql.exec("SELECT id,title,body,createdAt,updatedAt,revision FROM honolulu_archive WHERE id=?",e.id).toArray()[0];
   if(old&&old.title===e.title&&old.body===e.body&&old.createdAt===e.createdAt&&old.updatedAt===e.updatedAt)return json({entry:old});
   if(old&&body.expectedRevision!==old.revision)return json({error:"Shared copy changed. Refresh before replacing it."},409);
   if(!old&&body.expectedRevision)return json({error:"Shared copy no longer exists. Refresh before publishing."},409);
   if(!old&&sql.exec("SELECT count(*) AS n FROM honolulu_archive").one().n>=500)return json({error:"Archive is full"},409);
   const revision=crypto.randomUUID();
   sql.exec("INSERT INTO honolulu_archive (id,title,body,createdAt,updatedAt,revision) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,createdAt=excluded.createdAt,updatedAt=excluded.updatedAt,revision=excluded.revision",e.id,e.title,e.body,e.createdAt,e.updatedAt,revision);
   return json({entry:{id:e.id,title:e.title,body:e.body,createdAt:e.createdAt,updatedAt:e.updatedAt,revision}});
  });
 }
 if(body.action==="honolulu-remove"){
  if(!validId(body.id)||typeof body.expectedRevision!=="string")return json({error:"Invalid removal request"},400);
  return storage.transactionSync(()=>{
   const old=sql.exec("SELECT revision FROM honolulu_archive WHERE id=?",body.id).toArray()[0];
   if(!old)return json({removed:true});
   if(old.revision!==body.expectedRevision)return json({error:"Shared entry changed; refresh before removing."},409);
   sql.exec("DELETE FROM honolulu_archive WHERE id=?",body.id);
   return json({removed:true});
  });
 }
 return json({error:"Unsupported archive operation"},400);
}
export async function honoluluRequest(request,env){
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 if(!request.headers.get("Content-Type")?.startsWith("application/json"))return json({error:"JSON required"},415);
 if(!env.JOURNAL_STORE)return json({error:"Shared storage unavailable"},503);
 const reader=request.body?.getReader();if(!reader)return json({error:"Request required"},400);
 let size=0,raw="";const decoder=new TextDecoder();
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>200000){await reader.cancel();return json({error:"Request too large"},413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}finally{reader.releaseLock();}
 let body;try{body=JSON.parse(raw);}catch{return json({error:"Invalid JSON"},400);}
 if(!["honolulu-list","honolulu-publish","honolulu-remove"].includes(body?.action))return json({error:"Unsupported operation"},400);
 return env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
