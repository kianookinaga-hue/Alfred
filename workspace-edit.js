// Owner-requested, exact-target workspace edits. No model needed and no arbitrary code execution.
const NOTE_KEY="alfred-cloud-notes-v1", LOCAL_KEY="batcomputer-bridge-notes-v1", ORGANIZER_KEY="alfred-organizer-v1";
const rows=x=>Array.isArray(x)?x:[];
const same=(a,b)=>String(a||"").trim().toLowerCase()===String(b||"").trim().toLowerCase();
const reply=message=>({handled:true,reply:message});
const clean=s=>s.trim().replace(/^["“']|["”']$/g,"");
export function workspaceEditIntent(input) {
  const q=String(input||"").trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?/i,"");
  let m=q.match(/^(?:edit|update|replace)\s+(?:my\s+|the\s+|shared\s+)*(note|document|file)\s+(.+?)\s+(?:with|to read|to say)\s+([\s\S]+)$/i);
  if(m)return {kind:m[1].toLowerCase()==="note"?"note":"file",mode:"replace",target:clean(m[2]),content:m[3].trim()};
  m=q.match(/^append\s+([\s\S]+?)\s+to\s+(?:my\s+|the\s+|shared\s+)*(note|document|file)\s+(.+)$/i);
  if(m)return {kind:m[2].toLowerCase()==="note"?"note":"file",mode:"append",target:clean(m[3]),content:m[1].trim()};
  m=q.match(/^(?:rename|retitle)\s+(?:my\s+|the\s+)*(task|event|appointment|calendar entry)\s+(.+?)\s+to\s+(.+)$/i);
  if(m)return {kind:"organizer",entryKind:m[1].toLowerCase()==="task"?"task":"event",mode:"rename",target:clean(m[2]),title:clean(m[3])};
  m=q.match(/^reschedule\s+(?:my\s+|the\s+)*(task|event|appointment|calendar entry)\s+(.+?)\s+to\s+(\d{4}-\d{2}-\d{2})(?:\s+at\s+([01]\d|2[0-3]):([0-5]\d))?$/i);
  if(m)return {kind:"organizer",entryKind:m[1].toLowerCase()==="task"?"task":"event",mode:"reschedule",target:clean(m[2]),date:m[3],time:m[4]?m[4]+":"+m[5]:undefined};
  return null;
}
function changeText(old,intent){return intent.mode==="append"?old+(old?"\n":"")+intent.content:intent.content;}
function validDate(value){const d=new Date(value+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;}
export async function editWorkspace(env,intent){
  if(!env.MEMORY)return reply("Shared workspace is unavailable. Nothing was changed.");
  const mem=env.MEMORY;
  try{
    if(intent.kind==="note"){
      const [shared,local]=await Promise.all([mem.get(NOTE_KEY,"json"),mem.get(LOCAL_KEY,"json")]);
      const matches=rows(shared).filter(x=>same(x.title,intent.target)), localMatches=rows(local).filter(x=>same(x.title,intent.target));
      if(matches.length+localMatches.length!==1)return reply("Specify one exact, unique note title. Nothing was changed.");
      if(!matches.length)return reply("That note is stored on the desktop, not in shared editable notes. Nothing was changed.");
      const note=matches[0],content=changeText(String(note.content||""),intent);
      if(!content.trim()||content.length>10000)return reply("The edited note must contain 1 to 10,000 characters. Nothing was changed.");
      const updated={...note,content,modified:Date.now()};
      await mem.put(NOTE_KEY,JSON.stringify(rows(shared).map(x=>x.id===note.id?updated:x)));
      return reply("Saved the requested edit to shared note \""+note.title+"\".");
    }
    if(intent.kind==="organizer"){
      const entries=rows(await mem.get(ORGANIZER_KEY,"json"));
      const matches=entries.filter(x=>same(x.title,intent.target)&&(intent.entryKind==="task"?x.kind==="task":x.kind==="event"||x.kind==="schedule"));
      if(matches.length!==1)return reply("Specify one exact, unique organizer entry. Nothing was changed.");
      const entry=matches[0];
      let updated;
      if(intent.mode==="rename"){
        if(!intent.title.trim()||intent.title.length>200)return reply("Invalid title. Nothing was changed.");
        updated={...entry,title:intent.title};
      } else {
        if(!validDate(intent.date))return reply("Invalid date. Nothing was changed.");
        updated={...entry,date:intent.date,time:intent.time??entry.time};
      }
      await mem.put(ORGANIZER_KEY,JSON.stringify(entries.map(x=>x.id===entry.id?updated:x)));
      return reply("Saved organizer edit: "+updated.title+(updated.date?" on "+updated.date:"")+(updated.time?" at "+updated.time:"")+".");
    }
    if(intent.kind==="file"){
      // Shared library uses UUID keys and metadata; preserve the existing ID, name, and creation date.
      const {keys}=await mem.list({prefix:"shared-library:file:"});
      const matches=keys.filter(x=>same(x.metadata?.name,intent.target));
      if(matches.length!==1)return reply("Specify one exact, unique filename from Shared File Library. Nothing was changed.");
      const key=matches[0].name, meta=matches[0].metadata;
      if(!/\.(txt|md|csv|json|xml|log|tsv)$/i.test(meta.name))return reply("Only shared plain-text document formats can be edited by Alfred right now. Nothing was changed.");
      if(!Number.isFinite(meta.size)||meta.size>1024*1024)return reply("The file exceeds the current one MiB edit limit. Nothing was changed.");
      const found=await mem.getWithMetadata(key,"arrayBuffer");
      if(!found.value||found.metadata?.digest!==meta.digest)return reply("The file changed or could not be retrieved. Nothing was changed.");
      const old=new TextDecoder("utf-8",{fatal:true}).decode(found.value);
      const content=changeText(old,intent);
      if(!content.trim())return reply("An empty replacement is not permitted.");
      if(/\.json$/i.test(meta.name)){try{JSON.parse(content)}catch{return reply("The replacement would be invalid JSON. Nothing was changed.");}}
      const bytes=new TextEncoder().encode(content);
      if(bytes.length>1024*1024)return reply("The replacement exceeds one MiB. Nothing was changed.");
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      // Retain the previous version for recovery, outside the ordinary file listing.
      await mem.put("shared-library:previous:"+meta.id,found.value,{metadata:found.metadata});
      await mem.put(key,bytes,{metadata:{...meta,size:bytes.length,digest,modified:new Date().toISOString()}});
      return reply("Saved the requested edit to shared file \""+meta.name+"\". The previous version was retained.");
    }
    return reply("Unsupported edit. Nothing was changed.");
  }catch{return reply("The workspace edit could not be confirmed. Check the current saved data before retrying.");}
}
