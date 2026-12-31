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
        let sentence=-1;
        for(let i=prefix.length-2;i>=2000;i--){if(/[.!?]/.test(prefix[i])&&/\s/.test(prefix[i+1])){sentence=i;break;}}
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


// Start the first complete sentence while the model is still generating its reply.
// Subsequent text remains one continuous performance, rather than one request per token.
globalThis.AlfredEarlySpeech = class {
  constructor(enqueue) { this.enqueue=enqueue;this.first="";this.prefix="";this.pending=[];this.finished=false; }
  update(full) {
    if(this.finished||this.pending.length>=2||typeof full!=="string")return;
    const stream=full.trimStart();
    if(!stream.startsWith(this.prefix))return;
    const remainder=stream.slice(this.prefix.length);
    const text=remainder.trimStart();
    if(/^(?:#{1,6}\s*)?(?:\*\*|__)?(?:sources?|references|citations|bibliography)\b/i.test(text))return;
    // Require a following whitespace character to avoid treating a partial token as a boundary.
    // Scan past abbreviations rather than getting stuck on the first false boundary.
    // Short, complete conversational sentences can start TTS immediately.
    for(const boundary of text.slice(0,221).matchAll(/[.!?]\s+/g)) {
      const end=boundary.index+1;
      if(end>220)continue;
      if(end<10&&!/^(?:yes|no|done|ready|all set|of course)(?:, sir)?[.!]$/i.test(text.slice(0,end)))continue;
      const first=text.slice(0,end).trim();
      if(/\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|u\.s|a\.m|p\.m)\.$/i.test(first)||/\d\.$/.test(first)||/\b[A-Z]\.$/.test(first))continue;
      const previous=this.prefix;
      if(!this.first)this.first=first;
      this.prefix=stream.slice(0,previous.length+remainder.length-text.length+end);
      this.pending.push(Promise.resolve(this.enqueue(first,previous.slice(-400))));
      // Bound speculative generation to two complete sentences per reply.
      if(this.pending.length<2)this.update(full);
      return;
    }
  }
  async finish(full) {
    if(this.finished)return false;
    this.finished=true;
    const text=String(full||"").trim();
    if(!text)return false;
    // If a provider's final response doesn't agree with the stream, don't replay the first sentence.
    if(this.prefix&&!text.startsWith(this.prefix))return false;
    const rest=text.slice(this.prefix.length).trim();
    if(rest)this.pending.push(Promise.resolve(this.enqueue(rest,this.prefix.slice(-400))));
    return this.pending.length>0&&(await Promise.all(this.pending)).every(Boolean);
  }
};
