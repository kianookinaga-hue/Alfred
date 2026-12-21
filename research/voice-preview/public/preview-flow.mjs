// The conversation stream is decoded only into committed, complete sentences.
// No synthetic filler and no dropping or replacing the model's words.
export async function readReply(response,onDelta) {
  if(!response.ok) {const body=await response.json().catch(()=>({}));throw Error(body.error||'Conversation service unavailable');}
  if(!response.headers.get('Content-Type')?.includes('text/event-stream')){
    const body=await response.json();if(typeof body.text!=='string'||!body.text.trim())throw Error('No reply');
    onDelta(body.text);return body.text;
  }
  if(!response.body)throw Error('Missing response stream');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',answer='',done=false;
  function line(value){
    if(!value.startsWith('data:'))return;
    const payload=value.slice(5).trim();
    if(payload==='[DONE]'){done=true;return;}
    if(!payload||done)return;
    let obj;try{obj=JSON.parse(payload)}catch{return;}
    if(obj.error)throw Error('Conversation stream failed');
    const delta=obj.response??obj.choices?.[0]?.delta?.content;
    if(typeof delta==='string'){answer+=delta;onDelta(answer);}
  }
  try{
    while(!done){const result=await reader.read();buffer+=result.done?decoder.decode():decoder.decode(result.value,{stream:true});
      const lines=buffer.split(/\r?\n/);buffer=lines.pop()||'';for(const s of lines)line(s);
      if(result.done){if(buffer)line(buffer);break;}
    }
  }finally{try{await reader.cancel()}catch{}reader.releaseLock();}
  if(!answer.trim())throw Error('Alfred returned no text');
  return answer.trim();
}
export class SentenceStream {
  constructor(emit){this.emit=emit;this.committed='';this.finished=false;}
  update(full){
    if(this.finished||!full.startsWith(this.committed))return;
    const tail=full.slice(this.committed.length);
    for(const m of tail.matchAll(/[.!?]+(?=\s)/g)){
      const end=m.index+m[0].length,part=tail.slice(0,end).trim();
      if(part.split(/\s+/).length<3||/\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|a\.m|p\.m)\.$/i.test(part)||/\d\.$/.test(part)||/\b[A-Z]\.$/.test(part))continue;
      if(/[\[\]`]|\*\*|https?:/.test(part))break;
      this.committed+=tail.slice(0,end);this.emit(part);return;
    }
  }
  finish(full){
    if(this.finished)return;this.finished=true;
    if(!full.startsWith(this.committed))throw Error('Reply stream changed after speech began');
    const rest=full.slice(this.committed.length).trim();if(rest)this.emit(rest);
  }
}
export function playbackMode(session,kind){try{if(session)session.type=kind;}catch{}}
