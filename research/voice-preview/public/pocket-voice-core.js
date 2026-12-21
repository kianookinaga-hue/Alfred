/* Alfred's original Pocket Voice engine — same-origin, on-device restoration.
 * Existing voice profiles are read only. Never fall back to a preset or paid TTS.
 */
(function(root) {
  "use strict";
  const RATE = 24000;
  const APPROVAL = "alfred-pocket-voice-approved-v1";
  const BUNDLED = "bundled-alfred";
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
    const hash=await crypto.subtle.digest("SHA-256",pcm.buffer);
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

  function conditionReference(pcm, normalize=false) {
    const result=pcmCopy(pcm);
    if(!normalize)return result;
    let peak=0;
    for(const sample of result)peak=Math.max(peak,Math.abs(sample));
    const gain=Math.min(2,.82/peak);
    for(let i=0;i<result.length;i++)result[i]*=gain;
    return pcmCopy(result);
  }

  async function loadBundled({startSeconds=0,durationSeconds=10,normalize=false,offlineDecode=false}={}) {
    if(!Number.isFinite(startSeconds)||startSeconds<0||!Number.isFinite(durationSeconds)||durationSeconds<1||durationSeconds>10)
      throw err("Invalid reference window.");
    const response=await fetch("/alfred-voice.mp3.mp3",{credentials:"same-origin",cache:"default"});
    if(!response.ok) throw err("Alfred's original recording is unavailable.");
    const audio=await response.arrayBuffer();
    const Audio=root.AudioContext||root.webkitAudioContext;
    if(!Audio) throw err("This browser cannot decode the original recording.");
    const OfflineDecode=root.OfflineAudioContext||root.webkitOfflineAudioContext;
    const ctx=offlineDecode&&OfflineDecode?new OfflineDecode(1,1,RATE):new Audio({sampleRate:RATE});
    try {
      const data=await ctx.decodeAudioData(audio);
      // Keep the original studio's ten-second conditioning window.
      const offset=Math.round(startSeconds*RATE);
      const samples=Math.min(Math.floor(data.duration*RATE)-offset,Math.round(durationSeconds*RATE),MAX_PCM);
      if(samples<RATE) throw err("Original recording is too short.");
      if(data.sampleRate===RATE && data.numberOfChannels===1) return conditionReference(data.getChannelData(0).slice(offset,offset+samples),normalize);
      const Offline=root.OfflineAudioContext||root.webkitOfflineAudioContext;
      if(!Offline) throw err("Audio resampling is not supported.");
      const offline=new Offline(1,samples,RATE), source=offline.createBufferSource();
      source.buffer=data;source.connect(offline.destination);source.start(0,offset/RATE,samples/RATE);
      return conditionReference((await offline.startRendering()).getChannelData(0),normalize);
    } finally {if(typeof ctx.close==="function")await ctx.close().catch(()=>{});}
  }

  async function loadReference({approval=null,storage=root.localStorage,readVoices=readSavedVoices,readBundled=loadBundled,hash=fingerprint}={}) {
    let row=null,pcm,sourceId,label;
    if(approval?.sourceId===BUNDLED) {
      pcm=await readBundled();sourceId=BUNDLED;label="Original recording";
    } else {
      const voices=await readVoices();
      row=approval ? voices.find(v=>String(v.id)===approval.sourceId) : chooseSavedVoice(voices,storage.getItem("alfred-clone-id"));
      if(row) {pcm=pcmCopy(row.pcm);sourceId=String(row.id);label="Recovered saved Alfred voice";}
      else if(approval) throw err("Your approved Alfred voice profile is missing. Restore and listen again.");
      else {pcm=await readBundled();sourceId=BUNDLED;label="Original recording (saved profile not found)";}
    }
    pcm=pcmCopy(pcm);
    const digest=await hash(pcm);
    if(approval && (approval.sourceId!==sourceId || approval.digest!==digest)) throw err("The original voice reference has changed. Restore and listen again.");
    return {pcm,sourceId,label,digest};
  }

  class PocketEngine {
    constructor({makeWorker,makeCompatibilityWorker=null,onStatus=()=>{},clock=()=>performance.now(),timeout=180000,cancelGrace=2500}={}) {
      Object.assign(this,{makeWorker,makeCompatibilityWorker,onStatus,clock,timeout,cancelGrace});
      this.compatibilitySpent=false;
      this.worker=null;this.pending=null;this.warming=null;this.readyDigest=null;
      this.modelReady=false;this.preparing=null;this.startupMetrics=null;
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
      const worker=this.worker;this.worker=null;this.readyDigest=null;this.modelReady=false;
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
          job.onChunk(pcm,message.metrics||{});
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
      if(message.type===job.expected)this.complete(job,job.type==="encode_voice"?{cached:message.cached===true}:true);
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
    // Readiness is separate from voice identity: the heavy model can start
    // while the original reference is being read, but no speech is enabled
    // until conditioning has succeeded for that exact reference.
    prepare() {
      if(this.modelReady&&this.worker)return Promise.resolve();
      if(this.preparing)return this.preparing;
      if(this.pending)return Promise.reject(err("The original voice is busy."));
      const started=this.clock();
      const promise=(async()=>{
        try {
          try{await this.command("load",{customOnly:true},"loaded");}
          catch(error){
            if(!this.makeCompatibilityWorker||this.compatibilitySpent)throw error;
            this.compatibilitySpent=true;
            this.onStatus("Retrying the same model in iPhone compatibility mode…");
            this.create(true);
            await this.command("load",{customOnly:true},"loaded");
          }
          this.modelReady=true;
          this.startupMetrics={modelMs:Math.round(this.clock()-started),conditioningMs:null,cached:false};
        } catch(e){this.break(e);throw e;}
      })();
      this.preparing=promise;
      promise.finally(()=>{if(this.preparing===promise)this.preparing=null;}).catch(()=>{});
      return promise;
    }
    warm(reference) {
      if(this.readyDigest===reference.digest && this.worker) return Promise.resolve();
      if(this.warming){
        if(this.warming.digest!==reference.digest)return Promise.reject(err("Another voice is being restored."));
        return this.warming.promise;
      }
      if(this.pending&&!this.preparing)return Promise.reject(err("The original voice is busy."));
      const promise=(async()=>{
        try {
          await this.prepare();
          const started=this.clock();
          const audio=new Float32Array(reference.pcm);
          const result=await this.command("encode_voice",{audio,cacheReference:true},"voice_encoded",undefined,[audio.buffer]);
          this.readyDigest=reference.digest;
          this.startupMetrics={...this.startupMetrics,conditioningMs:Math.round(this.clock()-started),cached:result.cached===true};
        } catch(e) {this.break(e);throw e;}
      })();
      this.warming={digest:reference.digest,promise};
      promise.finally(()=>{if(this.warming?.promise===promise)this.warming=null;}).catch(()=>{});
      return promise;
    }
    generate(text,onChunk,{auditionSeed}={}) {
      if(!validText(text))return Promise.reject(err("Voice text must contain 1 to 4000 characters."));
      if(!this.readyDigest||!this.worker)return Promise.reject(err("Original voice is not ready."));
      return this.command("generate",{text:text.trim(),voice:"custom",lowLatency:true,...(Number.isInteger(auditionSeed)?{auditionSeed}:{})},"stream_ended",onChunk);
    }
    cancel() {
      const job=this.pending;
      if(job?.type!=="generate" || job.cancelled)return;
      job.cancelled=true;
      clearTimeout(job.timer);
      job.timer=setTimeout(()=>this.break(err("Local speech cancellation timed out.")),this.cancelGrace);
      try{this.worker.postMessage({type:"stop",data:{}});}catch(e){this.break(e);}
    }
  }

  // Pitch-preserving, bounded waveform-similarity overlap/add for decoded PCM.
  // Keep the first and last waveform samples intact at streaming boundaries.
  const SPEECH_TEMPO = 1.10;
  function fasterPCM(pcm, tempo=SPEECH_TEMPO) {
    const frame=768, hop=384, search=144;
    if(!Number.isFinite(tempo)||tempo<=1||tempo>1.15||pcm.length<frame*3||!pcm.some(x=>Math.abs(x)>0.00001))return pcm;
    const target=Math.round(pcm.length/tempo);
    const output=new Float32Array(target);
    output.set(pcm.subarray(0,frame));
    let filled=frame;
    for(let pos=hop;filled<target;pos+=hop){
      pos=Math.min(pos,target-frame);
      const overlap=filled-pos;
      const final=pos===target-frame;
      const expected=Math.round(pos*(pcm.length-frame)/(target-frame));
      let best=final?pcm.length-frame:expected;
      if(!final){
        let bestScore=-Infinity;
        const low=Math.max(0,expected-search), high=Math.min(pcm.length-frame,expected+search);
        for(let at=low;at<=high;at+=2){
          let dot=0,a=0,b=0;
          for(let j=0;j<overlap;j+=4){
            const x=output[pos+j],y=pcm[at+j];
            dot+=x*y;a+=x*x;b+=y*y;
          }
          const score=dot/Math.sqrt(a*b+1e-12)-0.0001*Math.abs(at-expected);
          if(score>bestScore){bestScore=score;best=at;}
        }
      }
      for(let j=0;j<frame;j++){
        if(j<overlap){
          const weight=(j+1)/overlap;
          output[pos+j]=output[pos+j]*(1-weight)+pcm[best+j]*weight;
        }else output[pos+j]=pcm[best+j];
      }
      filled=pos+frame;
    }
    return output;
  }

  // Quality-first: queue a small amount of unmodified PCM before speaking.
  // A single gentle gain/compressor chain smooths volume across the entire reply.
  class StreamPlayer {
    constructor(context,{lead=0.35,prebuffer=0.72,onFirst=()=>{},tempo=1,adaptive=false,paceAware=false,rate=RATE,clarity=false,raw=false}={}) {
      this.context=context;this.lead=lead;this.prebuffer=prebuffer;this.onFirst=onFirst;this.rate=rate===48000?48000:RATE;this.tempo=this.rate===RATE?tempo:1;
      this.nodes=new Map();this.next=0;this.first=false;this.cancelled=false;this.last=Promise.resolve();this.underruns=0;
      this.pending=[];this.pendingSamples=0;this.rebuffering=false;this.output=null;this.masterNodes=[];
      this.clarity=clarity;this.raw=raw;this.adaptive=adaptive;this.previousArrival=null;this.previousDuration=0;this.fastIntervals=0;this.firstAt=null;this.firstArrival=null;
      // Only the original-device research path opts into pace-aware playback.
      // Fast producers stream early; a sub-real-time producer buffers a
      // complete neural segment rather than breaking speech mid-word.
      this.paceAware=paceAware;this.segmentStarted=null;this.segmentArrival=null;
      this.probePace=false;this.holdSegment=false;this.paceMode="streaming";
    }
    destination() {
      if(this.output)return this.output;
      const c=this.context;
      if(this.raw)return c.destination;
      if(this.clarity && typeof c.createBiquadFilter==="function" && typeof c.createGain==="function"){
        // Playback-only presence EQ: retain the neural PCM and voice identity.
        // Remove rumble/mud without heavy compression or pitch manipulation.
        const hp=c.createBiquadFilter(), low=c.createBiquadFilter(), high=c.createBiquadFilter(), gain=c.createGain();
        const chain=[hp,low,high,gain];
        try {
          hp.type="highpass";hp.frequency.value=75;hp.Q.value=.707;
          low.type="lowshelf";low.frequency.value=300;low.gain.value=-2.5;
          high.type="highshelf";high.frequency.value=2600;high.gain.value=3;
          gain.gain.value=.88;
          hp.connect(low);low.connect(high);high.connect(gain);gain.connect(c.destination);
          this.masterNodes=chain;this.output=hp;return hp;
        } catch {
          for(const n of chain){try{n.disconnect()}catch{}}
          return c.destination;
        }
      }
      if(typeof c.createGain!=="function"||typeof c.createDynamicsCompressor!=="function")return c.destination;
      const gain=c.createGain(), compressor=c.createDynamicsCompressor();
      try{
        gain.gain.value=1.18;
        compressor.threshold.value=-12;compressor.knee.value=12;compressor.ratio.value=3;
        compressor.attack.value=.003;compressor.release.value=.18;
        gain.connect(compressor);compressor.connect(c.destination);
        this.masterNodes=[gain,compressor];this.output=gain;return gain;
      }catch{
        try{gain.disconnect();compressor.disconnect();}catch{}
        return c.destination;
      }
    }
    releaseOutput() {
      for(const n of this.masterNodes){try{n.disconnect();}catch{}}
      this.masterNodes=[];this.output=null;
    }
    schedule(pcm) {
      const c=this.context;
      const buffered=this.next-c.currentTime;
      const playable=(!this.first||buffered>=this.lead)?fasterPCM(pcm,this.tempo):pcm;
      const b=c.createBuffer(1,playable.length,this.rate);
      b.getChannelData(0).set(playable);
      const n=c.createBufferSource();n.buffer=b;n.connect(this.destination());
      const now=c.currentTime;
      const startupLead=this.adaptive&&!this.first&&this.fastIntervals>=2?Math.min(this.lead,.18):this.lead;
      const at=(!this.first||this.next<now)?now+startupLead:this.next;
      let finish;
      this.last=new Promise(r=>{finish=r;});
      const end=()=>{if(this.nodes.delete(n)){try{n.disconnect();}catch{}finish();}};
      this.nodes.set(n,end);n.onended=end;
      try{n.start(at);}catch(e){end();throw e;}
      this.next=at+b.duration;
      if(!this.first){this.first=true;this.firstAt=at;this.onFirst(at);}
    }
    beginSegment(){
      if(!this.paceAware||this.cancelled)return;
      this.segmentStarted=this.context.currentTime;this.segmentArrival=null;
      if(!this.first&&!this.pending.length){this.probePace=false;this.holdSegment=false;}
    }
    endSegment(){
      if(!this.paceAware||this.cancelled)return;
      // The generation finished, including short replies with less than a
      // normal startup buffer. Never wait for another chunk that won't arrive.
      if(this.pending.length)this.flush();
      this.probePace=false;this.holdSegment=false;
    }
    flush() {
      if(this.cancelled||!this.pending.length)return;
      const queued=this.pending,samples=this.pendingSamples;
      this.pending=[];this.pendingSamples=0;this.rebuffering=false;
      this.probePace=false;this.holdSegment=false;
      if(this.paceAware&&this.tempo===1&&queued.length>1){
        // One source for the reserve avoids per-chunk scheduling overhead.
        // All PCM is copied unchanged, including genuine pauses.
        const joined=new Float32Array(samples);let offset=0;
        for(const pcm of queued){joined.set(pcm,offset);offset+=pcm.length;}
        this.schedule(joined);
      }else for(const pcm of queued)this.schedule(pcm);
    }
    push(pcm,metrics={}) {
      if(this.cancelled)return;
      if(!pcm.length||pcm.some(x=>!Number.isFinite(x)))throw err("Invalid generated audio.");
      const now=this.context.currentTime,duration=pcm.length/this.rate;
      if(this.firstArrival===null)this.firstArrival=now;
      if(this.paceAware&&!this.first&&this.segmentStarted!==null){
        if(this.segmentArrival===null){
          // Conditioning can make the first chunk slow even when subsequent
          // decoding is fast: wait for a second measurement before deciding.
          this.probePace=now-this.segmentStarted>duration*1.25+.15;
        }else if(this.probePace){
          this.probePace=false;
          if(now-this.segmentArrival>=duration){this.holdSegment=true;this.paceMode="buffered";}
        }
      }
      this.segmentArrival=now;
      if(this.previousArrival!==null){
        const interval=now-this.previousArrival;
        this.fastIntervals=interval>0&&interval<=this.previousDuration*.60?this.fastIntervals+1:0;
      }
      this.previousArrival=now;this.previousDuration=duration;
      if(!this.first||this.rebuffering||this.next<now){
        if(this.first&&!this.rebuffering){
          this.underruns++;this.rebuffering=true;
          if(this.paceAware){this.holdSegment=true;this.paceMode="buffered";}
        }
        this.pending.push(pcm);this.pendingSamples+=pcm.length;
        const threshold=this.adaptive&&!this.first&&this.fastIntervals>=2
          ? Math.min(this.prebuffer,.48):this.prebuffer;
        if(this.paceAware&&(this.holdSegment||this.probePace)){
          // Finish the neural segment before resuming a slow producer. This
          // trades some start delay for continuous intra-segment speech.
          if(metrics.chunkEnd===true)this.flush();
        }else if(this.pendingSamples/this.rate+1e-9>=threshold||this.paceAware&&metrics.chunkEnd===true)this.flush();
      }else this.schedule(pcm);
    }
    async drain(){
      if(this.cancelled)return false;
      this.flush();await this.last;
      // Allow the compressor's small look-ahead/tail to finish before disconnecting.
      if(this.masterNodes.length)await new Promise(r=>setTimeout(r,30));
      this.releaseOutput();return this.first&&!this.cancelled;
    }
    cancel(){
      this.cancelled=true;this.pending=[];this.pendingSamples=0;
      for(const [n,end] of Array.from(this.nodes)){try{n.stop();}catch{}end();}
      this.releaseOutput();
    }
  }

  const MOSS_RATE=48000, MOSS_PROFILE=/^[a-f0-9]{64}$/;
  class PCM16Decoder {
    constructor(){this.carry=-1;}
    push(bytes){
      const pcm=new Float32Array(Math.floor((bytes.length+(this.carry>=0?1:0))/2));
      let i=0,out=0;
      const sample=(lo,hi)=>{const n=(hi<<8)|lo;return (n>32767?n-65536:n)/32768;};
      if(this.carry>=0&&bytes.length){pcm[out++]=sample(this.carry,bytes[i++]);this.carry=-1;}
      for(;i+1<bytes.length;i+=2)pcm[out++]=sample(bytes[i],bytes[i+1]);
      if(i<bytes.length)this.carry=bytes[i];
      return pcm;
    }
    finish(){if(this.carry>=0)throw err("Truncated dedicated PCM stream.");}
  }
  class MossEngine {
    constructor({fetcher=(...a)=>fetch(...a),getHeaders=()=>({}),clock=()=>performance.now(),timeout=15000}={}){
      Object.assign(this,{fetcher,getHeaders,clock,timeout});this.controller=null;
    }
    cancel(){this.controller?.abort();}
    async deadline(operation,controller){
      let timer,listener;
      try{
        return await Promise.race([operation,new Promise((_,reject)=>{
          listener=()=>reject(err("Dedicated voice interrupted."));
          if(controller.signal.aborted){listener();return;}
          controller.signal.addEventListener("abort",listener,{once:true});
          timer=setTimeout(()=>{reject(err("Dedicated voice connection stalled."));controller.abort();},this.timeout);
        })]);
      }finally{clearTimeout(timer);if(listener)controller.signal.removeEventListener("abort",listener);}
    }
    async probe(){
      const controller=new AbortController();
      const response=await this.deadline(this.fetcher("/api/moss/status",{method:"POST",headers:this.getHeaders(),signal:controller.signal}),controller);
      if(!response.ok)throw err((await this.deadline(response.json().catch(()=>null),controller))?.error||"Dedicated voice unavailable.");
      const info=await this.deadline(response.json(),controller);
      if(info?.ready!==true||!MOSS_PROFILE.test(info.profile)||info.sampleRate!==MOSS_RATE)throw err("Dedicated voice identity unavailable.");
      return info;
    }
    async generate(text,onChunk,expectedProfile=null){
      if(typeof text!=="string"||!text.trim()||text.length>600)throw err("Dedicated speech requires 1 to 600 characters.");
      if(this.controller)throw err("Dedicated voice is busy.");
      const controller=new AbortController();this.controller=controller;
      const started=this.clock();let firstMs=null,samples=0,bytes=0,reader=null,profile=null;
      try{
        const response=await this.deadline(this.fetcher("/api/moss/speech",{method:"POST",
          headers:{...this.getHeaders(),"Content-Type":"application/json"},
          body:JSON.stringify({text}),signal:controller.signal}),controller);
        if(!response.ok)throw err((await this.deadline(response.json().catch(()=>null),controller))?.error||"Dedicated voice unavailable.");
        profile=response.headers.get("X-Alfred-Voice-Profile");
        if(!MOSS_PROFILE.test(profile||"")||(expectedProfile&&profile!==expectedProfile)){
          await response.body?.cancel();throw err("Dedicated voice profile has changed. Listen and approve it again.");
        }
        if(response.headers.get("X-Sample-Rate")!=="48000"||response.headers.get("X-PCM-Format")!=="s16le"||response.headers.get("X-Channels")!=="1"||response.headers.get("Content-Type")?.split(";")[0]!=="audio/pcm"){
          await response.body?.cancel();throw err("Unsupported dedicated voice audio.");
        }
        reader=response.body?.getReader();if(!reader)throw err("Missing dedicated voice audio.");
        const decoder=new PCM16Decoder();
        while(!controller.signal.aborted){
          const {value,done}=await this.deadline(reader.read(),controller);
          if(done)break;
          bytes+=value.byteLength;if(bytes>MOSS_RATE*2*60)throw err("Dedicated voice exceeded audio limit.");
          const pcm=decoder.push(value);
          if(pcm.length){if(firstMs===null)firstMs=this.clock()-started;samples+=pcm.length;onChunk(pcm);}
        }
        if(controller.signal.aborted)return {ok:false};
        decoder.finish();if(!samples)throw err("Dedicated voice returned no audio.");
        return {ok:true,firstMs,generatedMs:this.clock()-started,audioSeconds:samples/MOSS_RATE,profile};
      }catch(e){if(controller.signal.aborted&&e.message!=="Dedicated voice connection stalled.")return {ok:false};throw e;}
      finally{if(reader){reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}if(this.controller===controller)this.controller=null;}
    }
  }

  // One producer-facing input stream per authorized assistant turn. The consumer
  // keeps the same audio player while the next finalized text segment arrives.
  class SpeechInput {
    constructor(){this.items=[];this.waiter=null;this.sealed=false;this.cancelled=false;this.text="";}
    push(text){
      if(this.sealed||this.cancelled||typeof text!=="string"||!text.trim())return false;
      text=text.trim();this.text+=(this.text?" ":"")+text;
      if(this.waiter){const wake=this.waiter;this.waiter=null;wake(text);}
      else this.items.push(text);
      return true;
    }
    next(){
      if(this.cancelled)return Promise.resolve(null);
      if(this.items.length)return Promise.resolve(this.items.shift());
      if(this.sealed)return Promise.resolve(null);
      if(this.waiter)throw err("Speech input already has a consumer.");
      return new Promise(resolve=>{this.waiter=resolve;});
    }
    seal(){this.sealed=true;if(this.waiter){this.waiter(null);this.waiter=null;}}
    cancel(){this.cancelled=true;this.items=[];this.seal();}
  }

  root.AlfredPocketVoice={RATE,APPROVAL,BUNDLED,chooseSavedVoice,pcmCopy,readSavedVoices,approved,approve,revoke,loadReference,loadBundledWindow:loadBundled,conditionReference,PocketEngine,StreamPlayer,SpeechInput,MossEngine,PCM16Decoder,MOSS_RATE,fasterPCM,SPEECH_TEMPO};
})(globalThis);


