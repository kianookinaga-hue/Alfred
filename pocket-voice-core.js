/* Alfred's original Pocket Voice engine — same-origin, on-device restoration.
 * Existing voice profiles are read only. Never fall back to a preset or paid TTS.
 */
(function(root) {
  "use strict";
  const RATE = 24000;
  // Keep older confirmations intact without letting them override the new recording.
  const APPROVAL = "alfred-pocket-voice-05d5-v1";
  const BUNDLED = "alfred-05d5";
  const MAX_PCM = RATE * 10;
  const err = text => new Error(text);
  const validText = text => typeof text === "string" && text.trim() && text.length <= 4000;

  function pcmCopy(value) {
    let result;
    if(value instanceof Float32Array) result = new Float32Array(value);
    else if(value instanceof ArrayBuffer && value.byteLength % 4 === 0) result = new Float32Array(value.slice(0));
    else if(Array.isArray(value) && value.length <= MAX_PCM) result = Float32Array.from(value);
    else throw err("The saved recording is unreadable.");
    if(result.length < RATE || result.length > MAX_PCM || result.some(x => !Number.isFinite(x) || Math.abs(x)>1.01) || !result.some(x => Math.abs(x)>0.0001))
      throw err("The saved recording is not a valid short 24 kHz voice reference.");
    return result;
  }

  function chooseSavedVoice(voices, preferredId) {
    if(!Array.isArray(voices)) return null;
    if(preferredId && preferredId!==BUNDLED) {
      const exact=voices.find(v=>String(v.id)===String(preferredId));
      if(exact) return exact;
    }
    const named=voices.filter(v=>typeof v.name==="string" && /^alfred(?:\b|$)/i.test(v.name.trim()));
    if(named.length>1) throw err("More than one saved Alfred voice exists. Select the original in Voice Studio first.");
    return named[0] || null;
  }

  function readSavedVoices(idb=root.indexedDB) {
    if(!idb) return Promise.reject(err("Voice storage is unavailable in this browser."));
    return new Promise((resolve,reject)=>{
      const request=idb.open("pocket-voice-db");
      let missing=false;
      request.onupgradeneeded=()=>{
        // An absent database must not be recreated or replace the old profile.
        missing=true;
        request.transaction.abort();
      };
      request.onerror=()=>missing?resolve([]):reject(err("Could not read the original voice profile."));
      request.onblocked=()=>reject(err("Close other Alfred tabs and try again."));
      request.onsuccess=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains("voices")) {db.close();resolve([]);return;}
        try {
          const get=db.transaction("voices","readonly").objectStore("voices").getAll();
          get.onsuccess=()=>{db.close();resolve(get.result);};
          get.onerror=()=>{db.close();reject(err("Could not read the original voice profile."));};
        } catch(e) {db.close();reject(e);}
      };
    });
  }

  async function fingerprint(pcm, crypto=root.crypto) {
    if(!crypto?.subtle) throw err("Secure voice verification is unavailable.");
    const hash=await crypto.subtle.digest("SHA-256", pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
  }

  function approved(storage=root.localStorage) {
    try {
      const value=JSON.parse(storage.getItem(APPROVAL)||"null");
      return value && typeof value.sourceId==="string" && /^[a-f0-9]{64}$/.test(value.digest) ? value : null;
    } catch {return null;}
  }

  function approve(reference, storage=root.localStorage) {
    if(!reference || typeof reference.sourceId!=="string" || !/^[a-f0-9]{64}$/.test(reference.digest)) throw err("Listen to a completed restoration test first.");
    storage.setItem(APPROVAL,JSON.stringify({sourceId:reference.sourceId,digest:reference.digest}));
  }

  function revoke(storage=root.localStorage) {storage.removeItem(APPROVAL);}

  async function loadBundled() {
    const response=await fetch("/alfred-05d5.wav",{credentials:"same-origin",cache:"default"});
    if(!response.ok) throw err("Alfred's original recording is unavailable.");
    const audio=await response.arrayBuffer();
    const Audio=root.AudioContext||root.webkitAudioContext;
    if(!Audio) throw err("This browser cannot decode the original recording.");
    const ctx=new Audio({sampleRate:RATE});
    try {
      const data=await ctx.decodeAudioData(audio);
      // Keep the original studio's ten-second conditioning window.
      const samples=Math.min(Math.floor(data.duration*RATE),MAX_PCM);
      if(samples<RATE) throw err("Original recording is too short.");
      if(data.sampleRate===RATE && data.numberOfChannels===1) return pcmCopy(data.getChannelData(0).slice(0,samples));
      const Offline=root.OfflineAudioContext||root.webkitOfflineAudioContext;
      if(!Offline) throw err("Audio resampling is not supported.");
      const offline=new Offline(1,samples,RATE), source=offline.createBufferSource();
      source.buffer=data;source.connect(offline.destination);source.start();
      return pcmCopy((await offline.startRendering()).getChannelData(0));
    } finally {await ctx.close().catch(()=>{});}
  }

  async function loadReference({approval=null,bundledDefault=false,storage=root.localStorage,readVoices=readSavedVoices,readBundled=loadBundled,hash=fingerprint}={}) {
    let row=null,pcm,sourceId,label;
    if(approval?.sourceId===BUNDLED||(!approval&&bundledDefault)) {
      pcm=await readBundled();sourceId=BUNDLED;label="Alfred 05D.5";
    } else {
      const voices=await readVoices();
      row=approval ? voices.find(v=>String(v.id)===approval.sourceId) : chooseSavedVoice(voices,storage.getItem("alfred-clone-id"));
      if(row) {pcm=pcmCopy(row.pcm);sourceId=String(row.id);label="Recovered saved Alfred voice";}
      else if(approval) throw err("Your approved Alfred voice profile is missing. Restore and listen again.");
      else {pcm=await readBundled();sourceId=BUNDLED;label="Alfred 05D.5 (saved profile not found)";}
    }
    pcm=pcmCopy(pcm);
    const digest=await hash(pcm);
    if(approval && (approval.sourceId!==sourceId || approval.digest!==digest)) throw err("The original voice reference has changed. Restore and listen again.");
    return {pcm,sourceId,label,digest};
  }

  class PocketEngine {
    constructor({makeWorker,makeCompatibilityWorker=null,onStatus=()=>{},clock=()=>performance.now(),timeout=180000,cancelGrace=2500,cacheEntries=1,realtime=false}={}) {
      Object.assign(this,{makeWorker,makeCompatibilityWorker,onStatus,clock,timeout,cancelGrace});
      this.compatibilitySpent=false;this.realtime=realtime;this.fastHistory=null;this.draft=null;
      this.cacheEntries=Math.max(1,Math.min(4,Math.floor(cacheEntries)||1));this.replies=new Map();
      this.worker=null;this.pending=null;this.warming=null;this.readyDigest=null;this.loading=null;this.modelsReady=false;
    }
    create(compatibility=false) {
      const worker=(compatibility ? this.makeCompatibilityWorker : this.makeWorker)();
      this.worker=worker;
      worker.onmessage=e=>{if(this.worker===worker)this.message(e.data);};
      worker.onerror=e=>{if(this.worker===worker)this.break(err(e?.message||"The local voice worker stopped."));};
      worker._flushPendingOutbound?.();
      return worker;
    }
    break(error) {
      const job=this.pending;this.pending=null;
      if(job){clearTimeout(job.timer);job.reject(error);}
      const worker=this.worker;this.worker=null;this.modelsReady=false;this.readyDigest=null;this.replay=null;this.replies.clear();this.fastHistory=null;
      try{worker?.terminate();}catch{}
    }
    arm(job) {
      clearTimeout(job.timer);
      job.timer=setTimeout(()=>this.break(err("Local speech timed out. Restart the restoration test.")),this.timeout);
    }
    complete(job,value,error) {
      if(this.pending!==job)return;
      this.pending=null;clearTimeout(job.timer);
      if(error)job.reject(error);else job.resolve(value);
    }
    message(message) {
      const job=this.pending;
      if(message?.type==="status") {if(job&&!job.cancelled){this.arm(job);this.onStatus(message.status);}return;}
      if(!job)return;
      if(message.type==="error") {
        const error=err(message.error||"Local voice generation failed.");
        // Generation emits a terminal event after an inference error. Stay busy
        // until it drains, so old chunks can never enter the next reply.
        if(job.type==="generate") {job.error=error;return;}
        this.break(error);return;
      }
      if(job.type==="generate" && message.type==="audio_chunk" && !job.cancelled && !job.error) {
        this.arm(job);
        try {
          const pcm=message.data instanceof Float32Array?message.data:new Float32Array(message.data);
          if(!pcm.length||pcm.some(x=>!Number.isFinite(x)))throw err("Invalid generated audio.");
          job.onChunk(pcm);
          job.samples+=pcm.length;
          if(job.firstMs===null)job.firstMs=this.clock()-job.started;
        } catch(e){job.error=e;this.cancel();}
        return;
      }
      if(job.type==="generate" && ["stream_ended","generation_stopped"].includes(message.type)) {
        const result={ok:!job.cancelled&&!job.error&&job.samples>0&&message.type==="stream_ended",
          firstMs:job.firstMs,generatedMs:this.clock()-job.started,audioSeconds:job.samples/RATE};
        this.complete(job,result,job.error);return;
      }
      if(message.type===job.expected)this.complete(job,true);
    }
    command(type,data,expected,onChunk=()=>{},transfer=[]) {
      if(this.pending) return Promise.reject(err("The original voice is already busy."));
      if(!this.worker)this.create();
      return new Promise((resolve,reject)=>{
        const job={type,expected,onChunk,resolve,reject,cancelled:false,error:null,samples:0,firstMs:null,started:this.clock(),timer:null};
        this.pending=job;this.arm(job);
        try {this.worker.postMessage({type,data},transfer);} catch(e) {this.break(e);}
      });
    }
    // Model initialization is independent of the private reference lookup.
    // Share a single startup across prewarming and real speech requests.
    prepare() {
      if(this.worker&&this.modelsReady)return Promise.resolve();
      if(this.loading)return this.loading;
      if(this.pending)return Promise.reject(err("The original voice is busy."));
      const promise=(async()=>{
        try{
          try{await this.command("load",{customOnly:true},"loaded");}
          catch(error){
            // The existing iPhone compatibility fallback uses the same model.
            if(!this.makeCompatibilityWorker||this.compatibilitySpent)throw error;
            this.compatibilitySpent=true;
            this.onStatus("Retrying the same model in iPhone compatibility mode…");
            this.create(true);
            await this.command("load",{customOnly:true},"loaded");
          }
          this.modelsReady=true;
        }catch(error){this.break(error);throw error;}
      })();
      this.loading=promise;
      promise.finally(()=>{if(this.loading===promise)this.loading=null;}).catch(()=>{});
      return promise;
    }
    warm(reference) {
      if(this.draft&&reference.digest!==this.draft.digest)return this.discardPrimeUnless("").then(()=>this.warm(reference));
      if(this.readyDigest===reference.digest && this.worker) return Promise.resolve();
      if(this.warming){
        if(this.warming.digest!==reference.digest)return Promise.reject(err("Another voice is being restored."));
        return this.warming.promise;
      }
      if(this.pending&&!this.loading)return Promise.reject(err("The original voice is busy."));
      const promise=(async()=>{
        try {
          await this.prepare();
          const audio=new Float32Array(reference.pcm);
          await this.command("encode_voice",{audio},"voice_encoded",undefined,[audio.buffer]);
          this.replay=null;this.replies.clear();this.fastHistory=null;this.readyDigest=reference.digest;
        } catch(e) {this.break(e);throw e;}
      })();
      this.warming={digest:reference.digest,promise};
      promise.finally(()=>{if(this.warming?.promise===promise)this.warming=null;}).catch(()=>{});
      return promise;
    }
    hasFastHistory() {
      const h=this.fastHistory;
      return !!(this.realtime&&h&&h.digest===this.readyDigest&&this.clock()-h.at<30000);
    }
    hasUltraHistory() {return this.hasFastHistory()&&this.fastHistory.ratio<=.35;}
    hasPrimed(text){const d=this.draft;return !!(d&&!d.abandoned&&d.digest===this.readyDigest&&d.text===conversational(String(text).trim()));}
    // One bounded local neural draft: no playback until exact acceptance.
    prime(text) {
      if(!this.realtime||!this.hasFastHistory()||!this.readyDigest||this.pending||this.draft||!validText(text))return false;
      const key=conversational(text.trim());
      if(this.replies.get(key)?.digest===this.readyDigest&&this.clock()-this.replies.get(key).at<60000)return false;
      const row={text:key,digest:this.readyDigest,chunks:[],samples:0,listener:null,abandoned:false,promise:null};
      row.promise=this.generate(key,pcm=>{
        if(row.abandoned)return;
        if(row.listener){row.listener(pcm);return;}
        row.samples+=pcm.length;
        if(row.samples>RATE*8){row.abandoned=true;this.cancel();return;}
        row.chunks.push(pcm.slice());
      });
      this.draft=row;
      row.promise.finally(()=>{if(this.draft===row)this.draft=null;}).catch(()=>{});
      return true;
    }
    discardPrimeUnless(text) {
      const row=this.draft;
      if(!row||(!row.abandoned&&row.digest===this.readyDigest&&row.text===conversational(String(text).trim())))return Promise.resolve();
      row.abandoned=true;row.chunks=[];this.cancel();
      return row.promise.catch(()=>{}).then(()=>{if(this.draft===row)this.draft=null;});
    }
    // Read-only, exact, reference-scoped PCM replay. This never starts the
    // worker and can be used while a cancelled generation drains.
    cachedPCM(text,digest) {
      if(!digest||digest!==this.readyDigest||!this.worker||!validText(text))return null;
      const row=this.replies.get(conversational(text.trim()));
      return row?.digest===digest&&this.clock()-row.at<60000?row.chunks.map(x=>x.slice()):null;
    }
    generate(text,onChunk) {
      if(!validText(text))return Promise.reject(err("Voice text must contain 1 to 4000 characters."));
      if(!this.readyDigest||!this.worker)return Promise.reject(err("Original voice is not ready."));
      text=conversational(text.trim());
      if(this.draft){
        const row=this.draft;
        if(!row.abandoned&&row.text===text&&row.digest===this.readyDigest){
          this.draft=null;row.listener=onChunk;
          for(const pcm of row.chunks)onChunk(pcm);
          row.chunks=[];
          return row.promise;
        }
        return this.discardPrimeUnless("").then(()=>this.generate(text,onChunk));
      }
      if(this.pending)return Promise.reject(err("The original voice is already busy."));
      // Bounded, per-reference, in-memory exact audio reuse. No new model,
      // persistent transcript store, or inference request for a cache hit.
      const time=this.clock();
      for(const [key,row] of this.replies)if(row.digest!==this.readyDigest||time-row.at>=60000)this.replies.delete(key);
      const previous=this.replies.get(text);
      if(previous?.digest===this.readyDigest){
        this.replies.delete(text);this.replies.set(text,previous);
        this.replay=previous;
        return Promise.resolve().then(()=>{
          for(const chunk of previous.chunks)onChunk(chunk.slice());
          return {ok:true,firstMs:0,generatedMs:0,audioSeconds:previous.seconds,replayed:true};
        });
      }
      this.replay=null;
      if(this.cacheEntries===1)this.replies.clear();
      const chunks=[];
      let samples=0;
      return this.command("generate",{text,voice:"custom",lowLatency:true,...(this.hasFastHistory()?{fastStart:true}:{}),...(this.hasUltraHistory()?{ultraStart:true}:{})},"stream_ended",pcm=>{
        samples+=pcm.length;
        if(samples<=RATE*8)chunks.push(pcm.slice());
        onChunk(pcm);
      }).then(result=>{
        // Adopt a smaller startup batch only after actual sustained generation
        // on this exact voice and worker. Interrupts and slow runs revoke it.
        this.fastHistory=result.ok&&result.audioSeconds>=.8&&result.generatedMs<=550*result.audioSeconds?
          {digest:this.readyDigest,at:this.clock(),ratio:result.generatedMs/(1000*result.audioSeconds)}:null;
        if(result.ok&&samples<=RATE*8){
          this.replay={text,digest:this.readyDigest,chunks,seconds:result.audioSeconds,at:this.clock()};
          this.replies.set(text,this.replay);
          // 16 seconds total (about 1.5 MiB at 24 kHz Float32), four entries max.
          while(this.replies.size>this.cacheEntries||[...this.replies.values()].reduce((n,row)=>n+row.seconds,0)>16)this.replies.delete(this.replies.keys().next().value);
        }
        return result;
      });
    }
    cancel() {
      if(this.draft){this.draft.abandoned=true;this.draft.chunks=[];}
      const job=this.pending;
      if(job?.type!=="generate" || job.cancelled)return;
      job.cancelled=true;this.fastHistory=null;
      clearTimeout(job.timer);
      job.timer=setTimeout(()=>this.break(err("Local speech cancellation timed out.")),this.cancelGrace);
      try{this.worker.postMessage({type:"stop",data:{}});}catch(e){this.break(e);}
    }
  }

  // Spoken-only rendering. Leave identifiers, numbers and quoted text alone.
  function conversational(text){
    if(/["“”`]|https?:|\\/.test(text))return text;
    return text
      // Only unmistakable direct-address forms, never technical uses of master.
      .replace(/(^|[.!?]\s+)(?:Master(?:\s+(?:Kiano|Bruce|Wayne))?)(?=\s*[,!?.])/gi,"$1Sir")
      .replace(/,\s*Master(?:\s+(?:Kiano|Bruce|Wayne))?(?=\s*[,!?.]|$)/gi,", sir")
      .replace(/\bI am\b/g,"I'm").replace(/\bI have (?=found|checked|finished|saved|noticed|reviewed|been)\b/gi,"I've ")
      .replace(/\bI will\b/g,"I'll").replace(/\bIt is\b/g,"It's")
      .replace(/\bThat is\b/g,"That's")
      .replace(/([.!?])\s+sir[.!]$/i,", sir$1").replace(/([,;])\s+/g,"$1 ");
  }

  // Prefer punctuation. Never split a word, decimal or common abbreviation.
  function phraseLength(text){
    const limit=110;
    if(text.length<=limit)return text.length;
    const head=text.slice(0,limit+1);
    for(const match of head.matchAll(/[.!?;,:]\s/g)){
      const n=match.index+1;
      if(n>=28&&!/\b(?:Mr|Ms|Mrs|Dr|St|Prof|etc|[A-Z])\.$/i.test(head.slice(0,n)))return n;
    }
    const gap=head.lastIndexOf(" ");
    return gap>=30?gap:Math.min(4000,text.length);
  }

  // Only edit near-silence in fully buffered phrases. Keep both edges of
  // internal pauses and leave breaths, pitch and voiced samples intact.
  function tightenPauses(pcm){
    let start=0,out=0,copy=null;
    while(start<pcm.length){
      if(Math.abs(pcm[start])>.0005){start++;continue;}
      let end=start+1;
      while(end<pcm.length&&Math.abs(pcm[end])<=.0005)end++;
      if(!start&&end===pcm.length)return pcm;
      const keep=!start?1440:end===pcm.length?2400:4800;
      if(end-start>keep+480){
        const left=!start?0:end===pcm.length?keep:keep/2;
        const cut=start+left;
        if(!copy)copy={data:new Float32Array(pcm.length),offset:0};
        copy.data.set(pcm.subarray(copy.offset,cut),out);
        out+=cut-copy.offset;
        copy.offset=end-(keep-left);
      }
      start=end;
    }
    if(!copy)return pcm;
    copy.data.set(pcm.subarray(copy.offset),out);
    return copy.data.subarray(0,out+pcm.length-copy.offset);
  }

  // Remove only a bounded initial near-silent lead-in, never a breath or
  // consonant. Inspect 10 ms windows with both peak and RMS limits. Preserve
  // 80 ms before any activity; an entirely silent clip is left unchanged.
  function quietLead(chunks){
    const window=240,limit=RATE*.6,pad=RATE*.08;
    let count=0,energy=0,peak=0;
    for(const chunk of chunks)for(const value of chunk){
      count++;energy+=value*value;peak=Math.max(peak,Math.abs(value));
      if(count%window===0){
        if(peak>.0015||energy>window*.0008**2)return {active:true,trim:Math.max(0,Math.min(limit,count-window-pad))};
        if(count>=RATE*.8)return {active:false,trim:0};
        energy=0;peak=0;
      }
    }
    return {active:false,trim:0};
  }

  class StreamPlayer {
    constructor(context,{stable=false,completeReply=false,lead=null,onFirst=()=>{},clock=()=>performance.now(),outputGain=1,adaptiveStart=false,fastHistory=false,ultraHistory=false,instantStart=false,responsiveStart=false,trimOnset=false,onTrim=()=>{},onVoiced=null,audioDestination=null}={}) {
      this.completeReply=completeReply;
      this.stable=stable;this.adaptiveStart=adaptiveStart;this.fastHistory=fastHistory;this.ultraHistory=ultraHistory;this.instantStart=instantStart;this.responsiveStart=responsiveStart;this.fastIntervals=0;
      this.trimOnset=trimOnset;this.onTrim=onTrim;this.streaming=false;this.probe=null;this.previousChunkAt=null;
      this.clock=clock;this.started=clock();this.held=[];this.heldSamples=0;this.batch=false;
      this.output=audioDestination||context.destination;
      // A memoryless playback gain/soft limiter has no attack/release
      // envelope, so it cannot pump or duck volume in response to peaks.
      let destination=this.output;
      this.filters=[];
      if(Number.isFinite(outputGain)&&outputGain>1&&context.createWaveShaper){
        const shaper=context.createWaveShaper(),gain=Math.min(2,outputGain);
        const curve=new Float32Array(4097);
        for(let i=0;i<curve.length;i++){
          const x=2*i/(curve.length-1)-1,a=Math.abs(x)*gain;
          const limited=a<=.72?a:.72+.26*(1-Math.exp(-(a-.72)/.26));
          curve[i]=Math.sign(x)*limited;
        }
        shaper.curve=curve;shaper.connect(destination);destination=shaper;
        this.output=shaper;this.filters.push(shaper);
      }
      if(context.createBiquadFilter){
        const bass=context.createBiquadFilter(),warmth=context.createBiquadFilter(),mudCut=context.createBiquadFilter(),clarity=context.createBiquadFilter();
        bass.type="highpass";bass.frequency.value=62;bass.Q.value=0.707;
        warmth.type="lowshelf";warmth.frequency.value=165;warmth.gain.value=2.4;
        mudCut.type="peaking";mudCut.frequency.value=340;mudCut.Q.value=1.2;mudCut.gain.value=-1.2;
        clarity.type="peaking";clarity.frequency.value=3100;clarity.Q.value=1.0;clarity.gain.value=2.4;
        bass.connect(warmth);warmth.connect(mudCut);mudCut.connect(clarity);clarity.connect(destination);
        this.output=bass;this.filters.push(bass,warmth,mudCut,clarity);
      }
      this.context=context;this.lead=lead;this.onFirst=onFirst;this.nodes=new Map();this.next=0;
      this.first=false;this.onVoiced=onVoiced;this.voiced=false;this.firstAt=null;this.cancelled=false;this.last=Promise.resolve();this.underruns=0;
    }
    push(pcm) {
      if(this.cancelled)return;
      if(!pcm.length||pcm.some(x=>!Number.isFinite(x)))throw err("Invalid generated audio.");
      if(this.stable){
        // Probe throughput before letting the clock run. A fixed two-second
        // reserve cannot sustain a producer slower than real time.
        if(this.streaming&&this.next>this.context.currentTime+0.06){
          this.schedule(pcm);
          return;
        }
        if(this.streaming){this.streaming=false;this.waitForPhrase=true;}
        this.held.push(pcm);this.heldSamples+=pcm.length;
        // Separate initial model latency from sustained throughput. Require
        // two fast intervals after a slow start before releasing the reserve.
        const now=this.clock(),elapsed=now-this.started;
        const duration=1000*this.heldSamples/RATE;
        const interval=this.previousChunkAt===null?Infinity:now-this.previousChunkAt;
        this.fastIntervals=interval<=.35*(1000*pcm.length/RATE)?this.fastIntervals+1:0;
        // Initial decoder latency is not the sustained rate. Two observed
        // fast intervals plus at least 320 ms of PCM prove a useful reserve.
        const recovered=this.responsiveStart&&this.adaptiveStart&&!this.first&&this.fastIntervals>=2&&duration>=320;
        // A shorter reserve is allowed only after two empirically fast chunks.
        // Slow or irregular generation retains the ordinary reserve/full phrase.
        const quick=this.adaptiveStart&&this.held.length>=2&&duration>=320&&(elapsed<=.5*duration||this.fastHistory)&&
          this.previousChunkAt!==null&&now-this.previousChunkAt<=.4*(1000*pcm.length/RATE);
        // Require proven sustained throughput and two current fast frames.
        const ultra=this.adaptiveStart&&this.ultraHistory&&this.held.length>=2&&duration>=160&&
          this.previousChunkAt!==null&&now-this.previousChunkAt<=.4*(1000*pcm.length/RATE);
        // A single already-large, rapidly generated frame batch is ample
        // reserve only for a recently proven very fast instance of this voice.
        // 80 ms batches, cold starts, and slower producers keep V30 safeguards.
        const instant=this.instantStart&&this.adaptiveStart&&this.ultraHistory&&!this.first&&
          this.held.length===1&&duration>=160&&elapsed<=.35*duration;
        if(!this.waitForPhrase&&(instant||recovered||this.held.length>=2&&(duration>=400||quick||ultra))){
          const caughtUp=this.probe&&this.held.length>=3&&
            duration-this.probe.duration>=400&&now-this.probe.at<=.65*(duration-this.probe.duration);
          if(instant||recovered||ultra||quick||elapsed<=.65*duration||caughtUp){
            // Initial PCM may consist entirely of decoder silence. Wait
            // for the bounded onset probe rather than playing dead air.
            // Keep 240 ms of surviving reserve; no extra wait for an
            // already-active ordinary first frame.
            const onset=this.trimOnset&&!this.first?quietLead(this.held):null;
            const waiting=onset&&duration<800&&(!onset.active||onset.trim>0&&this.heldSamples-onset.trim<RATE*.24);
            if(!waiting){
            this.streaming=true;
            this.flush();
            }
          }
        }
        if(!this.probe)this.probe={at:now,duration};
        this.previousChunkAt=now;
        return;
      }
      if(this.completeReply){
        this.held.push(pcm);
        this.heldSamples+=pcm.length;
        return;
      }
      const elapsed=this.clock()-this.started;
      // Probe a second chunk after a slow first pass. A slow model cannot
      // sustain live playback. Queue bounded phrases instead of broken words.
      if(!this.first&&!this.held.length&&this.lead===null&&elapsed>Math.max(500,2000*pcm.length/RATE)){
        this.probeAt=elapsed;this.batch=true;
      }else if(this.held.length===1&&!this.first){
        this.batch=elapsed-this.probeAt>1000*pcm.length/RATE;
      }
      if(this.batch||this.held.length){
        this.held.push(pcm);this.heldSamples+=pcm.length;
        if(!this.batch||this.heldSamples>=RATE*2)this.flush();
        return;
      }
      this.schedule(pcm);
    }
    endPhrase(){
      this.flush();
      this.streaming=false;
      this.waitForPhrase=false;this.probe=null;this.previousChunkAt=null;this.fastIntervals=0;
      this.started=this.clock();
    }
    flush(){
      if(this.completeReply||this.stable){
        if(this.cancelled||!this.heldSamples)return;
        // One Web Audio source avoids both starvation and per-chunk timing drift.
        const samples=new Float32Array(this.heldSamples);
        let offset=0;
        for(const chunk of this.held){samples.set(chunk,offset);offset+=chunk.length;}
        this.held=[];this.heldSamples=0;
        // Retain at least 240 ms of audio when the producer is still
        // running. Never trade the startup reserve for a lower metric.
        const trim=this.trimOnset&&!this.first?Math.min(quietLead([samples]).trim,this.streaming?Math.max(0,samples.length-RATE*.24):samples.length-1):0;
        if(trim>0)this.onTrim(Math.round(trim*1000/RATE));
        const ready=trim>0?samples.subarray(trim):samples;
        this.schedule(this.stable&&!this.streaming&&!this.waitForPhrase?tightenPauses(ready):ready);
        return;
      }
      const chunks=this.held;
      this.held=[];this.heldSamples=0;
      for(const chunk of chunks)this.schedule(chunk);
    }
    schedule(pcm){
      const c=this.context;
      const b=c.createBuffer(1,pcm.length,RATE);
      b.getChannelData(0).set(pcm);
      const n=c.createBufferSource();n.buffer=b;n.connect(this.output);
      const now=c.currentTime;
      if(this.first && this.next<now){this.underruns++;}
      // Keep 285 ms of scheduling headroom including the first chunk.
      // After a gap, rebuild the full recovery buffer.
      const lead=this.lead??(this.first?0.35:Math.max(0.045,0.285-b.duration));
      // When the preceding sentence is still scheduled, join its exact boundary.
      const at=(!this.first||this.next<now)?((this.notBefore||0)>now?this.notBefore:now+lead):this.next;
      // Smooth only true onsets, never the boundaries of contiguous chunks.
      if(!this.first||this.next<now){
        const samples=b.getChannelData(0), ramp=Math.min(72,samples.length);
        for(let i=0;i<ramp;i++)samples[i]*=i/ramp;
      }
      let finish;
      this.last=new Promise(r=>{finish=r;});
      const end=()=>{if(this.nodes.delete(n)){try{n.disconnect();}catch{}finish();}};
      this.nodes.set(n,end);n.onended=end;
      try{n.start(at);}catch(e){end();throw e;}
      this.next=at+b.duration;
      if(!this.first){this.first=true;this.firstAt=at;this.onFirst(at);}
      // Actual PCM onset estimate; do not mistake a queued silent prefix for
      // sound heard by the owner. The device output path remains unmeasured.
      if(this.onVoiced&&!this.voiced){
        const samples=b.getChannelData(0),window=240;
        for(let i=0;i<samples.length;i+=window){
          const end=Math.min(samples.length,i+window);let energy=0;
          for(let j=i;j<end;j++)energy+=samples[j]*samples[j];
          if(energy>=(end-i)*.002**2){
            this.voiced=true;this.onVoiced(Math.max(0,at+i/RATE-this.firstAt),at+i/RATE);break;
          }
        }
      }
    }
    disconnect(){for(const node of this.filters||[])node.disconnect();this.filters=[];}
    async drain(){this.flush();await this.last;this.disconnect();return this.first&&!this.cancelled;}
    cancel(){this.disconnect();this.held=[];this.heldSamples=0;this.cancelled=true;for(const [n,end] of Array.from(this.nodes)){try{n.stop();}catch{}end();}}
  }

  root.AlfredPocketVoice={phraseLength,conversational,RATE,APPROVAL,BUNDLED,chooseSavedVoice,pcmCopy,readSavedVoices,approved,approve,revoke,loadReference,PocketEngine,StreamPlayer};
})(globalThis);
