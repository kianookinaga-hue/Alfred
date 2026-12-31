// Explicit, literal note dictation, without an external model.
export function noteCreateIntent(input) {
  const q = String(input || '').trim();
  const m = q.match(/^(?:(?:hey )?alfred[, ]+)?(?:please )?(?:(?:can|could|would) you )?(?:create|make|write|save|take)\s+(?:a\s+|new\s+|a new\s+)?note\s*(?::\s*|(?:saying|that|with the text)\s+)([\s\S]+)$/i);
  const log=q.match(/^(?:(?:hey )?alfred[, ]+)?(?:please )?log that (i (?:need|want) .+)$/i);
  return m ? {content:m[1].trim()} : log ? {content:log[1].trim()} : null;
}
export async function createSavedNote(memory, content) {
  if (!memory) return {status:503,error:'Shared storage is unavailable.'};
  if (typeof content !== 'string' || !content.trim() || content.length > 10000) return {status:400,error:'Invalid note'};
  try {
    const key='alfred-cloud-notes-v1';
    const saved=await memory.get(key,'json');
    if (saved != null && !Array.isArray(saved)) return {status:503,error:'Unsupported note storage format. Nothing was changed.'};
    const rows=saved||[];
    if (rows.length>=100) return {status:409,error:'Cloud notes full'};
    const note={id:crypto.randomUUID(),title:content.trim().slice(0,80),content:content.trim(),modified:Date.now()};
    await memory.put(key,JSON.stringify([...rows,note]));
    return {status:200,note};
  } catch { return {status:503,error:'Note creation could not be confirmed. Check saved notes before retrying.'}; }
}
export async function dictateNote(memory, intent) {
  const result=await createSavedNote(memory,intent.content);
  return {handled:true,reply:result.note?'Saved your shared note.':result.error};
}
