// Natural-language tool selection is separate from execution. The model cannot execute code or bypass validation.
import { editWorkspace } from "./workspace-edit.js";
import { readSavedNotes } from "./note-access.js";
import { readDocuments } from "./document-access.js";
import { readWorkspace } from "./workspace-access.js";
const row=x=>Array.isArray(x)?x:[];
const clean=x=>typeof x==="string"?x.trim():"";
const reply=text=>({handled:true,reply:text});
const object=/\b(?:notes?|documents?|pdfs?|word|files?|photos?|pictures?|images?|calendar|schedule|appointments?|events?|tasks?|journal|screen|desktop|batcomputer|reminders?|notepad|organizer|equipment|diagnostics)\b/i;
const edit=/\b(?:create|edit|change|update|replace|append|add|put|write|save|rename|retitle|reschedule|move|push|bring|shift|rotate|turn|flip|crop|resize|make|share|apply|fix|correct|adjust|revise|set|remove|delete|complete|mark|cancel|open|launch|record|log)\b/i;
const read=/\b(?:read|view|see|look|show|tell|check|review|summari[sz]e|describe|analy[sz]e|find|search|list|inspect|what|which|when)\b/i;
const reference=/\b(?:it|that|this|those|them|the same one|the previous one)\b/i;
export function naturalWorkspaceCandidate(text){
 const q=clean(text);
 if(!q||/\b(?:search (?:the )?(?:web|internet|online)|google|web search)\b/i.test(q))return false;
 return (object.test(q)&&(edit.test(q)||read.test(q)))||(reference.test(q)&&edit.test(q)&&/^(?:(?:hey )?alfred[, ]+)?(?:please |could you |can you |would you |i want you to |i need you to |actually[, ]+|now )?(?:edit|change|update|replace|append|add|put|rename|reschedule|move|rotate|turn|flip|crop|resize|make|share|apply|fix|correct|adjust|revise|set|read|show|summarize|describe)\b/i.test(q));
}
export function explicitWorkspaceMutation(text){
 const q=clean(text).replace(/^(?:(?:hey )?alfred[,. ]+)?/i,"").replace(/^(?:please |actually[, ]+|now )*/i,"");
 if(/\b(?:how (?:do|can|would|should) (?:i|we)|how to|what if|what would happen|what happens|hypothetically|do not|don't|never|without (?:editing|changing|saving))\b/i.test(q))return false;
 // A calendar request can be embedded in a normal sentence, without a wake phrase.
 const calendar=/\b(?:calendar|schedule|appointment|event|reminder)\b/i;
 const calendarRequest=calendar.test(q)&&/\b(?:can|could|would|will) you(?: please)? (?:add|put|schedule|save|set|record|create|remind)\b|\b(?:i (?:want|need|would like) you to|i(?:'d|’d) like you to|let's|let’s) (?:add|put|schedule|save|set|record|create|remind)\b|\b(?:please (?:add|put|schedule|save|set|record|create|remind))\b/i.test(q);
 if(calendarRequest)return true;
 if(/^(?:schedule|remind me)\b/i.test(q)&&calendar.test(q))return true;
 return edit.test(q)&&(/^(?:can|could|would|will) you\b/i.test(q)||/^(?:i (?:want|need|would like) you to|i(?:'d|’d) like you to|i (?:want|need) (?:my|the))\b/i.test(q)||/^(?:create|edit|change|update|replace|append|add|put|write|save|rename|retitle|reschedule|move|push|bring|shift|rotate|turn|flip|crop|resize|make|share|apply|fix|correct|adjust|revise|set|complete|mark|open|launch|record|log)\b/i.test(q));
}
const str={type:"STRING"},num={type:"INTEGER"};
export const naturalWorkspaceDeclaration={
 name:"workspace_request",
 description:"Handle natural requests about the user's own Batcomputer workspace. Read or edit using existing authorized operations. Use only an operation explicitly requested in the latest user turn; never turn a question about how to do something into an edit. Select a target from the inventory when unique; ask for clarification if not. Use Honolulu dates and 24-hour time internally.",
 parameters:{type:"OBJECT",properties:{
  operation:{type:"STRING",enum:["read_note","list_notes","search_notes","read_document","analyze_document","search_documents","list_documents","workspace_status","screen_help","edit_status","replace_note","append_note","replace_text_file","append_document","replace_word_text","rotate_pdf","replace_journal","append_journal","rename_task","rename_event","reschedule_task","reschedule_event","rotate_photo","flip_photo","resize_photo","crop_photo","share_local_file","apply_local_revision","clarify"]},
  target:str,content:str,search:str,source:str,title:str,date:str,time:str,page:num,angle:num,axis:{type:"STRING",enum:["horizontally","vertically"]},width:num,height:num,x:num,y:num,question:str
 },required:["operation"]}
};
const readOps=new Set(["read_note","list_notes","search_notes","read_document","analyze_document","search_documents","list_documents","workspace_status","screen_help","edit_status","clarify"]);
const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const bounded=(s,n)=>typeof s==="string"&&s.trim().length>0&&s.length<=n;
export function validateNaturalWorkspace(args,latest){
 if(!args||typeof args!=="object")return null;
 const op=args.operation;
 if(!naturalWorkspaceDeclaration.parameters.properties.operation.enum.includes(op))return null;
 if(!readOps.has(op)&&!explicitWorkspaceMutation(latest))return null;
 const target=clean(args.target), content=clean(args.content), search=clean(args.search);
 if(op==="clarify")return {kind:"clarify",question:bounded(args.question,240)&&args.question.trim().endsWith("?")?args.question.trim():"I need a little more detail: which item or change did you mean?"};
 if(op==="list_notes")return {kind:"note-read",list:true};
 if(op==="search_notes"&&bounded(search,200))return {kind:"note-read",query:search};
 if(op==="read_note"&&bounded(target,200))return {kind:"note-read",title:target};
 if(op==="list_documents")return {kind:"document-read",mode:"list",query:["images","pdfs","documents"].includes(target)?target:"documents"};
 if(op==="search_documents"&&bounded(search,200))return {kind:"document-read",mode:"search",query:search};
 if(["read_document","analyze_document"].includes(op)&&bounded(target,200))return {kind:"document-read",mode:op==="read_document"?"read":"analyze",query:target};
 if(op==="workspace_status")return {kind:"workspace-read",intent:["files","shared-files","equipment","engineering","status"].includes(target)?target:"status"};
 if(op==="screen_help")return {kind:"screen-help"};
 if(op==="edit_status")return {kind:"edit-status"};
 if(!bounded(target,200))return null;
 const textEdits={replace_note:["note","replace"],append_note:["note","append"],replace_text_file:["file","replace"],append_document:["file","append"],replace_journal:["journal","replace"],append_journal:["journal","append"]};
 if(Object.hasOwn(textEdits,op)&&bounded(content,4000)){const [kind,mode]=textEdits[op];return {kind,mode,target,content};}
 if(op==="replace_word_text"&&bounded(search,1000)&&bounded(content,4000)&&/\.docx$/i.test(target))return {kind:"file",mode:"replace-text",target,search,content};
 if(op==="rotate_pdf"&&/\.pdf$/i.test(target)&&Number.isInteger(args.page)&&args.page>=1&&args.page<=200&&[90,-90,180].includes(args.angle))return {kind:"file",mode:"rotate-pdf",target,page:args.page,angle:args.angle};
 if(["rename_task","rename_event"].includes(op)&&bounded(args.title,200))return {kind:"organizer",mode:"rename",entryKind:op.endsWith("task")?"task":"event",target,title:clean(args.title)};
 if(["reschedule_task","reschedule_event"].includes(op)&&validDate(clean(args.date))&&(!args.time||/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)))return {kind:"organizer",mode:"reschedule",entryKind:op.endsWith("task")?"task":"event",target,date:args.date,time:args.time||undefined};
 if(op==="rotate_photo"&&[90,-90,180].includes(args.angle))return {kind:"photo",mode:"rotate",target,angle:args.angle};
 if(op==="flip_photo"&&["horizontally","vertically"].includes(args.axis))return {kind:"photo",mode:"flip",target,axis:args.axis};
 if(["resize_photo","crop_photo"].includes(op)&&[args.width,args.height].every(n=>Number.isInteger(n)&&n>0&&n<=8192)){
  if(op==="resize_photo")return {kind:"photo",mode:"resize",target,width:args.width,height:args.height};
  if([args.x,args.y].every(n=>Number.isInteger(n)&&n>=0&&n<=8192))return {kind:"photo",mode:"crop",target,x:args.x,y:args.y,width:args.width,height:args.height};
 }
 if(op==="share_local_file")return {kind:"local-file",mode:"share",target};
 if(op==="apply_local_revision"&&bounded(args.source,200))return {kind:"local-file",mode:"apply",target,source:clean(args.source)};
 return null;
}
export async function naturalWorkspaceContext(env){
 if(!env.MEMORY)return {};
 const mem=env.MEMORY;
 const safeGet=async key=>{try{return await mem.get(key,"json");}catch{return null;}};
 const [history,cloud,local,organizer,files,library]=await Promise.all([
  safeGet("alfred-unified-history"),safeGet("alfred-cloud-notes-v1"),safeGet("batcomputer-bridge-notes-v1"),safeGet("alfred-organizer-v1"),safeGet("batcomputer-bridge-files-v1"),
  Promise.resolve().then(()=>mem.list({prefix:"shared-library:file:"})).catch(()=>({keys:[]}))
 ]);
 const names=(items,key)=>row(items).filter(x=>typeof x?.[key]==="string").slice(0,100).map(x=>x[key].slice(0,200));
 return {recentUserTurns:row(history).filter(x=>x?.role==="user"&&typeof x.content==="string").slice(-5).map(x=>x.content.slice(0,350)),
  noteTitles:names([...row(cloud),...row(local)],"title"),organizer:row(organizer).slice(0,100).map(x=>({title:clean(x.title).slice(0,200),kind:x.kind,date:x.date,time:x.time})),
  localFilenames:names(files,"name"),sharedFilenames:names(row(library?.keys).map(x=>x.metadata),"name")};
}
export async function executeNaturalWorkspace(env,args,latest){
 const intent=validateNaturalWorkspace(args,latest);
 if(!intent)return reply("I couldn't establish the exact requested action. Nothing was changed. Tell me which item and what you would like done.");
 if(intent.kind==="clarify")return reply(intent.question);
 if(intent.kind==="note-read")return readSavedNotes(env.MEMORY,intent);
 if(intent.kind==="document-read")return readDocuments(env,intent);
 if(intent.kind==="workspace-read")return readWorkspace(env,intent.intent);
 return editWorkspace(env,intent);
}
