// Deterministic, authenticated read-only workspace queries. No model or provider required.
import { sharedLibrary } from "./shared-library.js";
export function workspaceReadIntent(input) {
  const q=String(input||"").trim().replace(/[.!?]+$/,"");
  if (/\b(?:delete|remove|create|write|save|edit|update|rename|send|upload|download|open|launch)\b/i.test(q)) return null;
  if (!/\b(?:list|show|read|check|review|what|which|access|see|tell|status)\b/i.test(q)) return null;
  if (/\b(?:batcomputer|desktop)\s+(?:connection|connectivity|status|access)\b/i.test(q)) return "status";
  if (/\b(?:equipment|maintenance)\b/i.test(q)) return "equipment";
  if (/\b(?:engineering reports?|system diagnostics|diagnostics|repair plan|optimization report)\b/i.test(q)) return "engineering";
  if (/\b(?:shared (?:file )?library|shared files)\b/i.test(q)) return "shared-files";
  if (/\b(?:my|local|desktop|batcomputer|saved|synchronized)\s+files\b/i.test(q) || /^(?:list|show)\s+(?:the\s+)?files$/i.test(q)) return "files";
  return null;
}
const asRows=x=>Array.isArray(x)?x:[];
const result=reply=>({handled:true,reply});
const summary=(rows,format)=>rows.slice(0,20).map(format).join("; ")+(rows.length>20?"; showing the first 20.":"");
export async function readWorkspace(env, intent) {
  if (!env.MEMORY) return result("Shared storage is unavailable. I could not check that workspace.");
  try {
    if (intent==="status") {
      const state=await env.MEMORY.get("batcomputer-bridge-status-v1","json");
      if (!state?.updated) return result("The Batcomputer has not sent a desktop snapshot yet.");
      const when=new Date(state.updated).toLocaleString("en-US",{timeZone:"Pacific/Honolulu",hour12:true});
      return result((Date.now()-state.updated<45000?"The desktop is connected.":"The desktop is offline or its heartbeat is stale.")+" Last synchronization: "+when+" HST. Open applications at that time: "+(asRows(state.openApps).join(", ")||"none")+".");
    }
    if (intent==="equipment") {
      if (!env.JOURNAL_STORE) return result("Equipment storage is unavailable.");
      const response=await env.JOURNAL_STORE.getByName("personal").fetch("https://journal.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"equipment-list"})});
      if (!response.ok) return result("I could not read the equipment log.");
      const data=await response.json();
      if (!Array.isArray(data.records)) return result("The equipment log returned an invalid result.");
      return result(data.records.length?"Equipment log: "+summary(data.records,x=>x.equipment+" ("+x.kind+")"+(x.due?", due "+x.due:"")+(x.details?": "+x.details:"")):"No saved equipment records.");
    }
    if (intent==="engineering") {
      const keys=["engineering:last-report","engineering:repair-plan","engineering:optimization-report","engineering:readiness"];
      const labels=["Diagnostics","Repair plan","Optimization","Readiness"];
      const values=await Promise.all(keys.map(k=>env.MEMORY.get(k,"json")));
      return result(values.some(x=>x!=null)?values.map((x,i)=>labels[i]+": "+(x==null?"not recorded":JSON.stringify(x).slice(0,1200))).join("\n"):"No engineering reports have been recorded.");
    }
    if (intent==="files"||intent==="shared-files") {
      const [response,local,state]=await Promise.all([
        sharedLibrary(new Request("https://workspace.internal/api/shared-library"),env.MEMORY),
        intent==="files"?env.MEMORY.get("batcomputer-bridge-files-v1","json"):null,
        intent==="files"?env.MEMORY.get("batcomputer-bridge-status-v1","json"):null
      ]);
      if (!response.ok) return result("I could not read the shared file library.");
      const data=await response.json();
      const shared=asRows(data.files);
      const sharedText=shared.length?"Shared library: "+summary(shared,x=>x.name):"The shared library is empty.";
      if (intent==="shared-files") return result(sharedText);
      const localText=!Array.isArray(local)?"No desktop file snapshot has been received.":local.length?"Last synchronized desktop filenames: "+summary(local,x=>x.name):"The last desktop snapshot contained no files.";
      return result(localText+(state?.updated?" Last sync: "+new Date(state.updated).toLocaleString("en-US",{timeZone:"Pacific/Honolulu",hour12:true})+" HST.":"")+" "+sharedText+" Desktop-only file contents are not synchronized.");
    }
    return result("That workspace is not supported.");
  } catch { return result("I could not retrieve the requested workspace. No access has been confirmed."); }
}
