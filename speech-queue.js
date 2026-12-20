// Prepare at most one sentence ahead while preserving playback order.
globalThis.AlfredSpeechQueue = class {
  constructor({prepare, play, onError=()=>{}}) {
    Object.assign(this,{prepare,play,onError});
    this.items=[];this.generation=0;this.running=false;
  }
  // Keep a single performance unless the server's character limit requires a split.
  async enqueueReply(text,previousText="") {
    const pending=[];
    let rest=text.trim();
    while(rest) {
      let end=Math.min(rest.length,4000);
      if(rest.length>end) {
        const prefix=rest.slice(0,end);
        const sentence=prefix.search(/[.!?]\s+(?![\s\S]*[.!?]\s)/);
        const space=prefix.lastIndexOf(" ");
        if(sentence>=2000) end=sentence+1;
        else if(space>=2000) end=space;
        else if(/[\uD800-\uDBFF]/.test(prefix.at(-1))) end--;
      }
      const part=rest.slice(0,end).trim();
      pending.push(this.enqueue(part,previousText));
      previousText=part.slice(-400);
      rest=rest.slice(end).trimStart();
    }
    return pending.length>0 && (await Promise.all(pending)).every(Boolean);
  }
  enqueue(text,previousText="") {
    const controller=new AbortController();
    let resolve;
    const result=new Promise(r=>{resolve=r});
    this.items.push({text,previousText,controller,resolve,ready:null,response:null,cancelled:false});
    this.prime();
    if(!this.running) this.drain(this.generation);
    return result;
  }
  prime() {
    for(const item of this.items.slice(0,2)) {
      if(item.ready) continue;
      item.ready=Promise.resolve().then(()=> {
        if(item.cancelled) throw new DOMException("Cancelled","AbortError");
        return this.prepare(item.text,item.controller.signal,item.previousText);
      }).then(response=>{
        item.response=response;
        if(item.cancelled) response?.body?.cancel().catch(()=>{});
        return {response};
      },error=>({error}));
    }
  }
  async drain(generation) {
    this.running=true;
    try {
      while(generation===this.generation && this.items.length) {
        const item=this.items[0];
        this.prime();
        const prepared=await item.ready;
        if(item.cancelled || generation!==this.generation) return;
        let played=false;
        try {
          if(prepared.error) throw prepared.error;
          played=await this.play(prepared.response,item.controller.signal);
        } catch(error) { if(!item.cancelled) this.onError(error); }
        if(generation!==this.generation) return;
        item.resolve(Boolean(played));
        this.items.shift();
        if(!played) {this.cancel();return;}
        this.prime();
      }
    } finally {if(generation===this.generation)this.running=false;}
  }
  cancel() {
    this.generation++;this.running=false;
    for(const item of this.items) {
      item.cancelled=true;item.controller.abort();
      item.response?.body?.cancel().catch(()=>{});
      item.resolve(false);
    }
    this.items=[];
  }
};


// Incremental conversation producer: start with a complete plain sentence or
// a substantial likely-independent opening clause,
// then batch longer completed prose while the reasoning stream is still open.
// Never release raw tokens, incomplete markup, citations, or a rewritten prefix.
globalThis.AlfredEarlySpeech = class {
  constructor(enqueue) { this.enqueue=enqueue;this.first="";this.committed="";this.pending=[];this.finished=false; }
  update(full) {
    if(this.finished||typeof full!=="string"||this.pending.length>=4)return;
    const text=full.trimStart();
    if(!text.startsWith(this.committed))return;
    const tail=text.slice(this.committed.length);
    const offset=tail.length-tail.trimStart().length;
    const next=tail.trimStart();
    if(/^(?:#{1,6}\s*)?(?:\*\*|__)?(?:sources?|references|citations|bibliography)\b/i.test(next))return;
    // First sentence starts quickly; subsequent batches trade a little lookahead
    // for fewer model resets. These bounds are experimental, not model constants.
    const min=this.first?80:10,max=220;
    let chosen=0;
    for(const boundary of next.slice(0,max+1).matchAll(/[.!?]\s+/g)) {
      const end=boundary.index+1;
      if(end<min||end>max)continue;
      const part=next.slice(0,end).trim();
      if(/^(?:#{1,6}\s|[-*+]\s|>)/.test(part)||/[\[\]`]|\*\*|__|https?:|\b(?:sources?|references|citations|bibliography)\s*:/i.test(part))break;
      if(/\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|u\.s|a\.m|p\.m)\.$/i.test(part)||/\d\.$/.test(part)||/\b[A-Z]\.$/.test(part))continue;
      chosen=end;
      if(!this.first)break;
    }
    // A stable comma can hand an opening clause to the voice while the
    // language model continues. Prefer complete sentences already available.
    // Never release tiny greetings, numbers, lists, or dependent fragments.
    if(!chosen&&!this.first){
      const match=next.slice(0,150).match(/^([^,;:.!?\n]{45,120}),\s+(?:and|but|so|yet)\s+(?=\S)/);
      if(match){
        const clause=match[1].trim();
        const plain=/^[A-Za-z][A-Za-z '’-]+$/.test(clause);
        const plausibleSubject=/^(?:I|We|You|He|She|They|It|That|This|The)\s/i.test(clause);
        const words=clause.split(/\s+/);
        if(plain&&plausibleSubject&&words.length>=8&&!/\b(?:and|or|but|to|of|for|with|the|a|an|in|on)$/i.test(clause))chosen=match[1].length+1;
      }
    }
    if(!chosen)return;
    const part=next.slice(0,chosen).trim(),previous=this.committed.slice(-400);
    if(!this.first)this.first=part;
    this.committed=text.slice(0,this.committed.length+offset+chosen);
    this.pending.push(Promise.resolve(this.enqueue(part,previous)));
  }
  async finish(full) {
    if(this.finished)return false;
    this.finished=true;
    const text=String(full||"").trim();
    if(!text||!text.startsWith(this.committed))return false;
    const rest=text.slice(this.committed.length).trim();
    if(rest)this.pending.push(Promise.resolve(this.enqueue(rest,this.committed.slice(-400))));
    return this.pending.length>0&&(await Promise.all(this.pending)).every(Boolean);
  }
};
