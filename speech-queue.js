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


// Start complete sentences as they arrive. The original speech adapter already
// generates and schedules them in order, including when playback overlaps inference.
globalThis.AlfredEarlySpeech = class {
  constructor(enqueue,{terminalBoundary=false,earlyClause=false,realtimeClause=false,ultraClause=false,shortAnswer=false,continuousClauses=false}={}) { this.enqueue=enqueue;this.terminalBoundary=terminalBoundary;this.earlyClause=earlyClause;this.realtimeClause=realtimeClause;this.ultraClause=ultraClause;this.shortAnswer=shortAnswer;this.continuousClauses=continuousClauses;this.first="";this.consumed="";this.previous="";this.pending=[];this.finished=false; }
  queue(text) {
    if(!this.first)this.first=text;
    this.pending.push(Promise.resolve(this.enqueue(text,this.previous.slice(-400))).catch(()=>false));
    this.previous=text;
  }
  update(full) {
    if(this.finished||typeof full!=="string")return;
    const text=full.trimStart();
    if(!text.startsWith(this.consumed))return;
    let rest=text.slice(this.consumed.length);
    while(rest) {
      const trimmed=rest.trimStart(),skip=rest.length-trimmed.length;
      if(/^(?:#{1,6}\s*)?(?:\*\*|__)?(?:sources?|references|citations|bibliography)\s*:/i.test(trimmed))return;
      let end=0;
      // Only the first natural independent-clause boundary, never code,
      // citations or a fragment lacking a clear terminal punctuation mark.
      if(this.earlyClause&&(!this.first||this.continuousClauses)){
        const clause=/^([^;]{24,96});\s+/.exec(trimmed);
        if(clause&&!/[\x60<>\"“”\[\]\n]|https?:|www\.|[.!?]\s/i.test(clause[1]))end=clause[1].length+1;
      }
      // A complete first main clause can start while the following clause is
      // still arriving, but never split a list, a quotation or a subordinate clause.
      if(this.realtimeClause&&(!this.first||this.continuousClauses)&&!end){
        const m=/^([^,]{18,84}),\s+(?:and|but)\s+(?:I|we|you|he|she|they|it|there|that|this)\b/i.exec(trimmed);
        if(m&&!/^(?:if|although|though|while|when|because|unless|since|after|before|once|whether|as)\b/i.test(m[1])&&
          !/[\x60<>"“”\[\]\n]|https?:|www\.|[.!?]\s/i.test(m[1])&&/\b(?:am|is|are|was|were|have|has|had|can|could|will|would|should|do|did|does|need|think|know|seems?|looks?|works?|understand|found|checked|remember|agree|see|said|feel|feels)\b/i.test(m[1]))end=m[1].length+1;
      }
      if(this.ultraClause&&(!this.first||this.continuousClauses)&&!end){
        const m=/^([^—–]{18,96})[ ]+[—–][ ]+(?:and |but |so )?(?:I|we|you|he|she|they|it|there|that|this)\b/i.exec(trimmed);
        if(m&&!/^(?:if|although|though|while|when|because|unless|since|after|before|once|whether|as)\b/i.test(m[1])&&
          !/[,`<>"“”\[\]\n]|https?:|www\.|[.!?]\s/i.test(m[1])&&/\b(?:am|is|are|was|were|have|has|had|can|could|will|would|should|do|did|does|need|think|know|seems?|looks?|works?|understand|found|checked|remember|agree|see|said|feel|feels)\b/i.test(m[1]))end=m[1].length+2;
      }
      for(const boundary of trimmed.matchAll(this.terminalBoundary?/[.!?](?:\s+|$)/g:/[.!?]\s+/g)) {
        const n=boundary.index+1;
        if(n>(this.continuousClauses?400:220)||end&&n>=end)break;
        if(n<10&&!/^(?:yes|no|done|ready|right|all set|of course|very good)(?:, sir)?[.!]$/i.test(trimmed.slice(0,n))&&
          !(this.shortAnswer&&/^(?:at (?:noon|dawn|dusk)|not yet|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|never|always|neither|both|none|all)[.]$/i.test(trimmed.slice(0,n))))continue;
        const first=trimmed.slice(0,n).trim();
        if(/\b(?:mr|mrs|ms|dr|st|vs|etc|prof|jr|sr|e\.g|i\.e|u\.s|a\.m|p\.m)\.$/i.test(first)||/\d\.$/.test(first)||/\b[A-Z]\.$/.test(first)||/\.\.$/.test(first))continue;
        if(n===trimmed.length&&/(?:https?:|www\.|[\x60]|\b[\w-]+\.[\w-]+\.$)/i.test(first))continue;
        end=n;break;
      }
      if(!end)return;
      this.queue(trimmed.slice(0,end).trim());
      this.consumed+=rest.slice(0,skip+end);
      rest=text.slice(this.consumed.length);
    }
  }
  // The provider terminal marker is not a persistence receipt. Queue only
  // confirmed text now; finish still waits for the normal successful DONE.
  seal(full) {
    if(this.finished)return false;
    this.finished=true;
    const text=String(full||"").trim();
    if(!text||!text.startsWith(this.consumed))return false;
    const rest=text.slice(this.consumed.length).trim().split(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:sources?|references|citations|bibliography)\s*:/i)[0].trim();
    if(rest)this.queue(rest);
    this.sealed=text;
    return true;
  }
  async finish(full) {
    if(this.completed)return false;
    this.completed=true;
    if(!this.finished&&!this.seal(full))return false;
    if(this.sealed!==String(full||"").trim())return false;
    return this.pending.length>0&&(await Promise.all(this.pending)).every(Boolean);
  }
};


// Read-only speculation on stable interim text. Never dispatch a model, action,
// memory write or playback here. Only prepare existing local signature audio.
globalThis.AlfredSpeculativeTurn = class {
  constructor({classify,prepare,delay=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id),stableMs=180}){
    Object.assign(this,{classify,prepare,delay,cancel,stableMs});this.timer=null;this.draft="";
  }
  observe(text){
    if(text===this.draft)return;
    this.clear();this.draft=text;
    const intent=this.classify(text);
    if(intent)this.timer=this.delay(()=>{this.timer=null;if(this.draft===text)this.prepare(intent);},this.stableMs);
  }
  clear(){if(this.timer!==null)this.cancel(this.timer);this.timer=null;this.draft="";}
};


// Pure request preparation. No transcript dispatch, action, network or model
// work occurs until the selected turn is accepted. Encode private history once
// for the current in-memory revision, and trim exactly as the legacy loop did.
globalThis.AlfredVoicePayload = {
  prepare(history,facts){
    const h=history.slice(-12).map(item=>JSON.stringify({role:item.role,content:String(item.content||"").slice(0,1500)}));
    const f=facts.slice(-100).filter(f=>typeof f?.content==="string").map(f=>JSON.stringify({content:f.content.slice(0,160)}));
    return {history:h,facts:f,historyJSON:h.join(","),factsJSON:f.join(",")};
  },
  build(message,stream,speechTiming,prepared){
    const prefix=JSON.stringify({message,stream:!!stream,speechPipeline:!!stream,speechTiming:!!speechTiming}).slice(0,-1)+',"history":[';
    const middle='],"memory":[',suffix=']}';
    const h=prepared.history,f=prepared.facts;
    const size=a=>a.reduce((n,x)=>n+x.length,Math.max(0,a.length-1));
    let length=prefix.length+middle.length+suffix.length+(prepared.historyJSON?.length??size(h))+(prepared.factsJSON?.length??size(f)),i=0,j=0;
    while(length>24000&&i<h.length){length-=h[i].length+(i<h.length-1?1:0);i++;}
    while(length>24000&&j<f.length){length-=f[j].length+(j<f.length-1?1:0);j++;}
    return prefix+(i===0&&prepared.historyJSON!==undefined?prepared.historyJSON:h.slice(i).join(","))+middle+(j===0&&prepared.factsJSON!==undefined?prepared.factsJSON:f.slice(j).join(","))+suffix;
  }
};
