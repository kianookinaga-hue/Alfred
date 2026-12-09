// Read requests use authenticated shared storage without requiring a model call.
export function noteReadIntent(text) {
  const q=String(text||"").trim().replace(/[.!?]+$/,"");
  if(!/\bnotes?\b/i.test(q) || /\b(?:create|save|write|add|delete|remove|edit|update|make|record|store)\b/i.test(q))return null;
  if(!/\b(?:read|show|list|find|search|access|check|review|what|which|see|tell|view|open)\b/i.test(q))return null;
  const search=q.match(/\b(?:search|find)\s+(?:my\s+|the\s+)?notes\s+(?:for|containing|about)\s+(.+)$/i);
  if(search)return {title:"",query:search[1].trim(),list:false};
  const named=q.match(/\bnote\s+(?:(?:called|named|titled|about)\s+)?(.+)$/i);
  const title=named?.[1]?.replace(/^["']|["']$/g,"").replace(/,?\s+(?:please|sir|alfred)$/i,"").trim();
  return {title:title||"",list:/\b(?:list|titles|which)\b/i.test(q)};
}
export async function readSavedNotes(memory,intent) {
  if(!memory)return {handled:true,reply:"Shared note storage is unavailable. I could not check your notes."};
  try {
    const [cloud,desktop]=await Promise.all([
      memory.get("alfred-cloud-notes-v1","json"),
      memory.get("batcomputer-bridge-notes-v1","json")
    ]);
    const rows=[...(Array.isArray(cloud)?cloud:[]),...(Array.isArray(desktop)?desktop:[])].filter(x=>x&&typeof x.content==="string");
    if(!rows.length)return {handled:true,reply:Array.isArray(desktop)
      ?"There are no saved notes in the synchronized Batcomputer snapshot or shared notes."
      :"There are no shared notes yet, and the Batcomputer has not synchronized its local notes. Open the Batcomputer with its Alfred connection enabled so it can send its snapshot."};
    let matches=rows;
    if(intent.query){const q=intent.query.toLowerCase();matches=rows.filter(x=>String(x.title||"").toLowerCase().includes(q)||x.content.toLowerCase().includes(q));if(!matches.length)return {handled:true,reply:"No matching synchronized notes."};}
    if(intent.title) {
      const needle=intent.title.toLowerCase();
      const exact=rows.filter(x=>String(x.title||"").toLowerCase()===needle);
      matches=exact.length?exact:rows.filter(x=>String(x.title||"").toLowerCase().includes(needle));
      if(!matches.length)return {handled:true,reply:"I found saved notes, but none with that title. Available titles are "+rows.slice(0,20).map(x=>x.title||"Untitled").join("; ")+". Which one should I read?"};
      if(matches.length>1)return {handled:true,reply:"More than one saved note matches. Please specify one of these titles: "+matches.slice(0,20).map(x=>x.title||"Untitled").join("; ")+ "."};
    }
    if(intent.list)return {handled:true,reply:"Saved notes: "+matches.slice(0,20).map(x=>x.title||"Untitled").join("; ")+(matches.length>20?". Showing the first 20.":".")};
    const selected=matches.slice(0,5);
    const limit=intent.title?12000:1500;
    const result=selected.map(x=>(x.title||"Untitled")+": "+(x.content.trim().slice(0,limit)||"This note is empty.")+(x.content.trim().length>limit?" [Excerpt ends.]":"")).join("\n");
    return {handled:true,reply:"From your saved shared notes and last synchronized Batcomputer snapshot:\n"+result+(matches.length>5?"\nI read the first five notes. Ask for another by title.":"")};
  }catch{return {handled:true,reply:"The shared note storage could not be read. Please try again. I have not checked the contents."};}
}
