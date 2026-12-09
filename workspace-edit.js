import { editDocx, editPdf } from "./document-edit.js";
// Owner-requested, exact-target workspace edits. No model needed and no arbitrary code execution.
const NOTE_KEY="alfred-cloud-notes-v1", LOCAL_KEY="batcomputer-bridge-notes-v1", ORGANIZER_KEY="alfred-organizer-v1";
const rows=x=>Array.isArray(x)?x:[];
const same=(a,b)=>String(a||"").trim().toLowerCase()===String(b||"").trim().toLowerCase();
const reply=message=>({handled:true,reply:message});
const clean=s=>s.trim().replace(/^["“']|["”']$/g,"");
export function workspaceEditIntent(input) {
  const q=String(input||"").trim().replace(/^(?:(?:hey )?alfred[, ]+)?(?:please )?/i,"");
  if (/^(?:check|show|report)\s+(?:my\s+|the\s+)?(?:workspace edit status|last edit status)$/i.test(q)) return {kind:"edit-status"};
  if (/^(?:view|see|read|look at|analyze|analyse|inspect)\s+(?:my\s+|the\s+)?(?:batcomputer\s+|desktop\s+)?screen[.!?]*$/i.test(q))return {kind:"screen-help"};
  let m=q.match(/^share\s+(?:my\s+|the\s+)?(?:local|desktop|batcomputer)\s+file\s+(.+)$/i);
  if(m)return {kind:"local-file",mode:"share",target:clean(m[1])};
  m=q.match(/^apply\s+(?:the\s+)?shared\s+(?:revision\s+of\s+)?(?:file\s+)?(.+?)\s+to\s+(?:my\s+|the\s+)?(?:local|desktop|batcomputer)\s+file\s+(.+)$/i);
  if(m)return {kind:"local-file",mode:"apply",source:clean(m[1]),target:clean(m[2])};
  m=q.match(/^rotate\s+(?:my\s+|the\s+|shared\s+)?(?:photo|image)\s+(.+?)\s+(clockwise|counterclockwise|180 degrees)$/i);
  if(m)return {kind:"photo",mode:"rotate",target:clean(m[1]),angle:m[2].toLowerCase()==="clockwise"?90:m[2].toLowerCase()==="counterclockwise"?-90:180};
  m=q.match(/^flip\s+(?:my\s+|the\s+|shared\s+)?(?:photo|image)\s+(.+?)\s+(horizontally|vertically)$/i);
  if(m)return {kind:"photo",mode:"flip",target:clean(m[1]),axis:m[2].toLowerCase()};
  m=q.match(/^resize\s+(?:my\s+|the\s+|shared\s+)?(?:photo|image)\s+(.+?)\s+to\s+(\d{1,4})\s*(?:x|×|by)\s*(\d{1,4})(?:\s+pixels)?$/i);
  if(m)return {kind:"photo",mode:"resize",target:clean(m[1]),width:Number(m[2]),height:Number(m[3])};
  m=q.match(/^crop\s+(?:my\s+|the\s+|shared\s+)?(?:photo|image)\s+(.+?)\s+to\s+(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})$/i);
  if(m)return {kind:"photo",mode:"crop",target:clean(m[1]),x:Number(m[2]),y:Number(m[3]),width:Number(m[4]),height:Number(m[5])};
  m=q.match(/^replace\s+text\s+"([^"]{1,1000})"\s+with\s+"([^"]{1,4000})"\s+in\s+(?:my\s+|the\s+|shared\s+)*(?:document|file)\s+(.+\.docx)$/i);
  if(m)return {kind:"file",mode:"replace-text",target:clean(m[3]),search:m[1],content:m[2]};
  m=q.match(/^rotate\s+page\s+(\d{1,3})\s+of\s+(?:my\s+|the\s+|shared\s+)*(?:pdf|document|file)\s+(.+?\.pdf)\s+(clockwise|counterclockwise|180 degrees)$/i);
  if(m)return {kind:"file",mode:"rotate-pdf",target:clean(m[2]),page:Number(m[1]),angle:m[3].toLowerCase()==="clockwise"?90:m[3].toLowerCase()==="counterclockwise"?-90:180};
  m=q.match(/^(?:edit|update|replace)\s+(?:my\s+|the\s+)?journal entry\s+(?:containing\s+)?(.+?)\s+(?:with|to read|to say)\s+([\s\S]+)$/i);
  if(m)return {kind:"journal",mode:"replace",target:clean(m[1]),content:m[2].trim()};
  m=q.match(/^append\s+([\s\S]+?)\s+to\s+(?:my\s+|the\s+)?journal entry\s+(?:containing\s+)?(.+)$/i);
  if(m)return {kind:"journal",mode:"append",target:clean(m[2]),content:m[1].trim()};
  m=q.match(/^(?:edit|update|replace)\s+(?:my\s+|the\s+|shared\s+)*(note|document|file)\s+(.+?)\s+(?:with|to read|to say)\s+([\s\S]+)$/i);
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
    if(intent.kind==="edit-status"){
      const last=await mem.get("batcomputer-note-edit-result-v1","json");
      return reply(last?("Last acknowledged desktop workspace edit: "+(last.ok?"saved.":"not saved. "+last.reason)+" "+new Date(last.at).toLocaleString("en-US",{timeZone:"Pacific/Honolulu",hour12:true})+" HST."):"No desktop workspace edit has been acknowledged yet.");
    }
    if(intent.kind==="journal"){
      if(!env.JOURNAL_STORE)return reply("Transactional journal storage is unavailable. Nothing was changed.");
      const result=await env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"journal-edit",query:intent.target,mode:intent.mode,content:intent.content})});
      const data=await result.json();
      return reply(result.ok&&data.entry?"Saved the journal edit. The previous content was retained.":data.error||"Journal edit not confirmed.");
    }
    if(intent.kind==="note"){
      const [shared,local]=await Promise.all([mem.get(NOTE_KEY,"json"),mem.get(LOCAL_KEY,"json")]);
      const matches=rows(shared).filter(x=>same(x.title,intent.target)), localMatches=rows(local).filter(x=>same(x.title,intent.target));
      if(matches.length+localMatches.length!==1)return reply("Specify one exact, unique note title. Nothing was changed.");
      if(!matches.length){
        const note=localMatches[0], state=await mem.get("batcomputer-bridge-status-v1","json");
        if(!state?.noteEdits||Date.now()-state.updated>=45000)return reply("The desktop is offline or does not support remote note edits yet. Nothing was changed.");
        const content=changeText(String(note.content||""),intent);
        if(!content.trim()||content.length>10000)return reply("The edited note must contain 1 to 10,000 characters. Nothing was changed.");
        const key="batcomputer-bridge-commands-v1", pending=rows(await mem.get(key,"json")).filter(x=>Date.now()-x.created<120000);
        if(pending.length>=12)return reply("The desktop command queue is full. Nothing was changed.");
        const command={id:crypto.randomUUID(),kind:"note-edit",noteId:note.id,expectedModified:note.modified,expectedContent:note.content,content,created:Date.now()};
        await mem.put(key,JSON.stringify([...pending,command]));
        return reply("Queued edit to desktop note \""+note.title+"\". The desktop has not confirmed the change. Ask me to check workspace edit status.");
      }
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
    if(intent.kind==="screen-help")return reply("Open Shared File Library on Batcomputer, choose Share one screen snapshot and approve the preview. If your device does not support screen capture, upload a screenshot instead. Then ask me to describe the named image. I cannot see your screen until you share it.");
    if(intent.kind==="local-file"){
      const state=await mem.get("batcomputer-bridge-status-v1","json");
      if(!state?.fileActions||Date.now()-state.updated>=45000)return reply("The updated Batcomputer must be open on the device holding the file.");
      const local=rows(await mem.get("batcomputer-bridge-files-v1","json")).filter(x=>x.type!=="folder"&&same(x.name,intent.target));
      if(local.length!==1)return reply("Specify a unique filename from the last desktop snapshot. Nothing was changed.");
      const command={id:crypto.randomUUID(),kind:"local-file",mode:intent.mode,name:local[0].name,created:Date.now()};
      if(intent.mode==="apply"){
        const {keys}=await mem.list({prefix:"shared-library:file:"});
        const matches=keys.filter(x=>same(x.metadata?.name,intent.source));
        if(matches.length!==1)return reply("Specify one unique shared revision filename.");
        const meta=matches[0].metadata;
        if(meta.name.split(".").pop().toLowerCase()!==command.name.split(".").pop().toLowerCase())return reply("The file extensions must match.");
        command.fileId=meta.id;command.digest=meta.digest;command.sourceName=meta.name;
      }
      const key="batcomputer-bridge-commands-v1",pending=rows(await mem.get(key,"json")).filter(x=>Date.now()-x.created<120000);
      if(pending.length>=12)return reply("Desktop command queue is full.");
      await mem.put(key,JSON.stringify([...pending,command]));
      return reply("Queued the file request. Approve it on the Batcomputer holding the file. Ask me to check workspace edit status for confirmation.");
    }
    if(intent.kind==="photo"){
      const {keys}=await mem.list({prefix:"shared-library:file:"});
      const matches=keys.filter(x=>same(x.metadata?.name,intent.target));
      if(matches.length!==1)return reply("Specify one exact, unique shared photo filename. Nothing was changed.");
      const meta=matches[0].metadata;
      if(!/\.(png|jpe?g|webp)$/i.test(meta.name)||!meta.digest||meta.size>8*1024*1024)return reply("Only shared JPEG, PNG and WebP images up to 8 MiB can be edited.");
      const state=await mem.get("batcomputer-bridge-status-v1","json");
      if(!state?.photoEdits||Date.now()-state.updated>=45000)return reply("Open the updated Batcomputer on an authorized device so it can process the photo edit.");
      const key="batcomputer-bridge-commands-v1",pending=rows(await mem.get(key,"json")).filter(x=>Date.now()-x.created<120000);
      if(pending.length>=12)return reply("The desktop command queue is full.");
      const command={id:crypto.randomUUID(),kind:"photo-edit",fileId:meta.id,digest:meta.digest,name:meta.name,edit:intent,created:Date.now()};
      await mem.put(key,JSON.stringify([...pending,command]));
      return reply("Queued the requested photo edit to "+meta.name+". Ask me to check workspace edit status for the confirmed result.");
    }
    if(intent.kind==="file"){
      // Shared library uses UUID keys and metadata; preserve the existing ID, name, and creation date.
      const {keys}=await mem.list({prefix:"shared-library:file:"});
      const matches=keys.filter(x=>same(x.metadata?.name,intent.target));
      if(matches.length!==1)return reply("Specify one exact, unique filename from Shared File Library. Nothing was changed.");
      const key=matches[0].name, meta=matches[0].metadata;
      const word=/\.docx$/i.test(meta.name), pdf=/\.pdf$/i.test(meta.name), text=/\.(txt|md|csv|json|xml|log|tsv)$/i.test(meta.name);
      if(!word&&!pdf&&!text)return reply("Use the photo editing or file replacement controls for this format. Nothing was changed.");
      const limit=(word||pdf?8:1)*1024*1024;
      if(!Number.isFinite(meta.size)||meta.size>limit)return reply("The file exceeds the supported edit limit. Nothing was changed.");
      const found=await mem.getWithMetadata(key,"arrayBuffer");
      if(!found.value||found.metadata?.digest!==meta.digest)return reply("The file changed or could not be retrieved. Nothing was changed.");
      let bytes;
      if(word||pdf){
        try{bytes=await (word?editDocx:editPdf)(new Uint8Array(found.value),intent);}
        catch(e){return reply("Document edit not saved: "+String(e?.message||"Unsupported document").slice(0,300));}
      }else{
        if(!["replace","append"].includes(intent.mode))return reply("Use append or replace for this text file.");
        const old=new TextDecoder("utf-8",{fatal:true}).decode(found.value), content=changeText(old,intent);
        if(!content.trim())return reply("An empty replacement is not permitted.");
        if(/\.json$/i.test(meta.name)){try{JSON.parse(content)}catch{return reply("The replacement would be invalid JSON. Nothing was changed.");}}
        bytes=new TextEncoder().encode(content);
      }
      if(bytes.length>limit)return reply("The replacement exceeds the supported edit limit. Nothing was changed.");
      const latest=await mem.getWithMetadata(key,"arrayBuffer");
      if(latest.metadata?.digest!==meta.digest)return reply("The file changed before saving. Nothing was changed.");
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      // Retain the previous version for recovery, outside the ordinary file listing.
      await mem.put("shared-library:previous:"+meta.id,found.value,{metadata:found.metadata});
      await mem.put(key,bytes,{metadata:{...meta,size:bytes.length,digest,modified:new Date().toISOString()}});
      return reply("Saved the requested edit to shared file \""+meta.name+"\". The previous version was retained.");
    }
    return reply("Unsupported edit. Nothing was changed.");
  }catch{return reply("The workspace edit could not be confirmed. Check the current saved data before retrying.");}
}
