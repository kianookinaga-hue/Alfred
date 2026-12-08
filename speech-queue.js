// Prepare at most one sentence ahead while preserving playback order.
globalThis.AlfredSpeechQueue = class {
  constructor({prepare, play, onError=()=>{}}) {
    Object.assign(this,{prepare,play,onError});
    this.items=[];this.generation=0;this.running=false;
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
