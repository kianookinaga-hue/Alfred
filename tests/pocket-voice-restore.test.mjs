import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import "../pocket-voice-core.js";
const P=globalThis.AlfredPocketVoice;
const pcm=(value=.2)=>new Float32Array(24000).fill(value);
const record=(id,name="Alfred",value=.2)=>({id,name,pcm:pcm(value)});
function storage(initial={}) {
 const data=new Map(Object.entries(initial));
 return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)};
}
const hash=async data=>data[0]>.3?"b".repeat(64):"a".repeat(64);
const ref=(id="9",digest="a".repeat(64))=>({sourceId:id,digest,pcm:pcm(),label:"Recovered saved Alfred voice"});
class FakeWorker {
 constructor(){this.messages=[];this.terminated=false;}
 postMessage(message) {
  this.messages.push(message);
  if(message.type==="load")queueMicrotask(()=>this.emit("loaded"));
  if(message.type==="encode_voice")queueMicrotask(()=>this.emit("voice_encoded"));
 }
 emit(type,extras={}){this.onmessage?.({data:{type,...extras}});}
 terminate(){this.terminated=true;}
}
function engine() {
 const workers=[];
 const e=new P.PocketEngine({makeWorker:()=>{const w=new FakeWorker();workers.push(w);return w;}, timeout:1000,cancelGrace:25});
 return {e,workers};
}
test("recover explicitly selected legacy PCM without choosing an arbitrary other voice",async()=>{
 const readVoices=async()=>[record(1,"Alternate"),record(2)];
 const result=await P.loadReference({storage:storage({"alfred-clone-id":"2"}),readVoices,readBundled:()=>assert.fail("unexpected bundled fallback"),hash});
 assert.equal(result.sourceId,"2");assert.equal(result.label,"Recovered saved Alfred voice");
 assert.equal(P.chooseSavedVoice([record(1,"Other")],null),null);
 assert.throws(()=>P.chooseSavedVoice([record(1),record(2)],null),/More than one/);
});
test("missing legacy profile uses the original bundled reference only for the explicit listening test",async()=>{
 let called=0;
 const result=await P.loadReference({storage:storage(),readVoices:async()=>[],readBundled:async()=>{called++;return pcm();},hash});
 assert.equal(result.sourceId,P.BUNDLED);assert.match(result.label,/saved profile not found/);assert.equal(called,1);
});
test("approved voice must retain the exact profile and fingerprint",async()=>{
 const st=storage();P.approve(ref(),st);
 const approval=P.approved(st);assert.deepEqual(approval,{sourceId:"9",digest:"a".repeat(64)});
 const got=await P.loadReference({approval,storage:st,readVoices:async()=>[record(9)],hash});
 assert.equal(got.digest,approval.digest);
 await assert.rejects(P.loadReference({approval,storage:st,readVoices:async()=>[record(9,"Alfred",.4)],hash}),/changed/);
 await assert.rejects(P.loadReference({approval,storage:st,readVoices:async()=>[],readBundled:()=>assert.fail("must not fall back"),hash}),/missing/);
 P.revoke(st);assert.equal(P.approved(st),null);
});
test("invalid legacy PCM never reaches the worker",()=>{
 for(const v of [new Float32Array(24000),new Float32Array(24000).fill(NaN),new Float32Array(24001).fill(2),new Float32Array(240001).fill(.2)])
   assert.throws(()=>P.pcmCopy(v),/valid short/);
});
test("load only custom voice models and reuse warmed original state",async()=>{
 const {e,workers}=engine();
 const a=e.warm(ref());const b=e.warm(ref());assert.equal(a,b);await a;
 await e.warm(ref());
 assert.equal(workers.length,1);
 assert.deepEqual(workers[0].messages.map(m=>m.type),["load","encode_voice"]);
 assert.equal(workers[0].messages[0].data.customOnly,true);
 assert.equal(workers[0].messages[1].data.audio.length,24000);
 await e.warm(ref("10","b".repeat(64)));
 assert.deepEqual(workers[0].messages.map(m=>m.type),["load","encode_voice","encode_voice"]);
});
test("native startup failure can retry the same local model using the iPhone compatibility runtime",async()=>{
 const native=new FakeWorker(),compat=new FakeWorker();
 native.postMessage=function(message){this.messages.push(message);queueMicrotask(()=>this.emit("error",{error:"native WASM startup failed"}));};
 const e=new P.PocketEngine({makeWorker:()=>native,makeCompatibilityWorker:()=>compat,timeout:1000});
 await e.warm(ref());
 assert.equal(native.terminated,true);
 assert.deepEqual(compat.messages.map(m=>m.type),["load","encode_voice"]);
 assert.equal(compat.messages[0].data.customOnly,true);
 assert.equal(e.readyDigest,ref().digest);
});
test("stream chunks immediately before full inference completes; custom voice only",async()=>{
 const {e,workers}=engine();await e.warm(ref());
 const seen=[];let finished=false;
 const generated=e.generate("Hello Kiano.",p=>seen.push(p.length)).then(v=>{finished=true;return v;});
 const w=workers[0];assert.deepEqual(w.messages.at(-1).data,{text:"Hello Kiano.",voice:"custom",lowLatency:true});
 w.emit("audio_chunk",{data:new Float32Array(5760).fill(.1)});
 assert.deepEqual(seen,[5760]);assert.equal(finished,false);
 w.emit("audio_chunk",{data:new Float32Array(1920).fill(.1)});w.emit("stream_ended");
 const result=await generated;assert.equal(result.ok,true);assert.equal(result.audioSeconds,.32);
 assert.notEqual(result.firstMs,null);
});
test("cancel discards late audio and waits for worker stop acknowledgement",async()=>{
 const {e,workers}=engine();await e.warm(ref());let count=0;
 const p=e.generate("Old reply",()=>count++),w=workers[0];
 w.emit("audio_chunk",{data:new Float32Array(1920).fill(.2)});e.cancel();
 assert.equal(w.messages.at(-1).type,"stop");
 w.emit("audio_chunk",{data:new Float32Array(1920).fill(.2)});assert.equal(count,1);
 await assert.rejects(e.generate("New reply",()=>{}),/busy/);
 w.emit("generation_stopped");assert.equal((await p).ok,false);
 const next=e.generate("New reply",()=>count++);w.emit("audio_chunk",{data:new Float32Array(1920).fill(.2)});w.emit("stream_ended");
 assert.equal((await next).ok,true);assert.equal(count,2);
});
test("a stuck cancellation resets the worker rather than poisoning the next reply",async()=>{
 const {e,workers}=engine();await e.warm(ref());
 const p=e.generate("Old reply",()=>{});e.cancel();
 await assert.rejects(p,/cancellation timed out/);assert.equal(workers[0].terminated,true);
 await e.warm(ref());assert.equal(workers.length,2);
});
test("inference failure never falls back to presets or another service",async()=>{
 const {e,workers}=engine();await e.warm(ref());const p=e.generate("Hello.",()=>{});
 workers[0].emit("error",{error:"inference failed"});workers[0].emit("stream_ended");
 await assert.rejects(p,/inference failed/);
 assert.equal(workers[0].messages.filter(m=>m.type==="generate").length,1);
});
function context(){
 const nodes=[];
 return {currentTime:10,nodes,destination:{},createBuffer(_c,n,rate){return{duration:n/rate, getChannelData:()=>new Float32Array(n)};},
 createBufferSource(){const n={connect(){},disconnect(){},start(t){this.when=t;},stop(){this.stopped=true;}};nodes.push(n);return n;}};
}
test("playback starts on first model chunk, schedules continuous audio, and stops at once",async()=>{
 const c=context();let first=0;
 const player=new P.StreamPlayer(c,{onFirst:()=>first++});
 player.push(new Float32Array(5760).fill(.2));assert.equal(first,1);assert.equal(c.nodes.length,1);assert.equal(c.nodes[0].when,10.045);
 player.push(new Float32Array(1920).fill(.2));assert.ok(Math.abs(c.nodes[1].when-10.285)<1e-8);
 const drained=player.drain();player.cancel();assert.equal(await drained,false);assert.ok(c.nodes.every(n=>n.stopped));
});
test("release routes all spoken replies exclusively to Pocket Voice",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const assets=await readFile(new URL("../.assetsignore",import.meta.url),"utf8");
 const worker=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
 assert.match(html,/function currentVoiceProvider\(\) \{ return "local"; \}/);
 assert.doesNotMatch(html,/<option value="elevenlabs">/);
 assert.match(html,/id="test-original-voice"/);
 assert.match(html,/id="approve-original-voice" hidden/);
 assert.match(html,/unlockCloneAudio\(\);\s*return speakOriginal\(t,cloneEpoch\)/);
 assert.doesNotMatch(html,/fastSpeechQueue\.enqueueReply\(/);
 assert.match(assets,/!\/pocket-voice-core\.js/);
 assert.match(worker,/emit\("generation_stopped"\)/);
 assert.match(html,/new Worker\("\.\/inference-worker\.js\?v=59"\)/);
});

test("ordinary replies use the local engine without a confirmation and never retry through ElevenLabs",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf('function speak(t,previousText='),html.indexOf('let greetingStarted='));
 let calls=[],muted=false,fail=false;
 const scope={latestSpeech:"",holding:false,cloneEpoch:7,localStorage:{getItem:()=>muted?"1":null},
  unlockCloneAudio:()=>calls.push("unlock"),
  speakOriginal:async(text,epoch)=>{calls.push([text,epoch]);return !fail;},
  fastSpeechQueue:{enqueueReply:()=>assert.fail("Paid cloud speech must never be called")}};
 vm.createContext(scope);vm.runInContext(source,scope);
 assert.equal(await scope.speak("Hello"),true);
 assert.deepEqual(calls,["unlock",["Hello",7]]);
 fail=true;
 assert.equal(await scope.speak("Try again"),false);
 assert.deepEqual(calls.slice(2),["unlock",["Try again",7]]);
 muted=true;assert.equal(await scope.speak("Muted"),false);
 assert.equal(calls.length,4);
});
test("local warm-up reads the original recording before confirmation, preserves confirmation, and retries only locally",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function warmOriginalVoice(){"),html.indexOf("function speakOriginal("));
 let reads=[],warms=[],approval=null;
 const ref={sourceId:"original",digest:"a".repeat(64),label:"Original recording"};
 const scope={pocketReference:null,originalWarm:null,voiceStatus:{},
  AlfredPocketVoice:{approved:()=>approval,loadReference:async({approval:a})=>{reads.push(a);if(a?.sourceId==="missing")throw Error("missing");return ref;}},
  pocketEngine:{warm:async r=>warms.push(r)}};
 vm.createContext(scope);vm.runInContext(source,scope);
 const first=scope.warmOriginalVoice(),second=scope.warmOriginalVoice();
 assert.equal(first,second);
 assert.equal(await first,ref);assert.deepEqual(reads,[null]);assert.equal(warms.length,1);
 assert.match(scope.voiceStatus.textContent,/listening confirmation pending/);
 approval={sourceId:"original",digest:ref.digest};
 assert.equal(await scope.warmOriginalVoice(),ref);assert.equal(reads.length,1);
 approval={sourceId:"missing",digest:ref.digest};
 await assert.rejects(scope.warmOriginalVoice(),/missing/);
 assert.equal(reads.length,2);assert.equal(reads[1],approval);
});
test("worker decode batches adapt to estimated playback buffer without changing legacy defaults",async()=>{
 const source=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
 const scope={self:{location:{origin:"https://alfred.test"},postMessage(){}},console:{log(){}}};
 vm.createContext(scope);vm.runInContext(source,scope);
 assert.equal(scope.chunkGapSamples(24000,true),2160);
 assert.equal(scope.chunkGapSamples(24000,false),6000);
 const threshold=scope.playbackDecodeThreshold;
 assert.equal(threshold(true,true,0),3);assert.equal(threshold(false,true,.2),3);
 assert.equal(threshold(false,true,.8),6);assert.equal(threshold(false,true,1.3),12);
 assert.equal(threshold(false,false,0),12);
});
test("slow synthesis queues a contiguous phrase and cancellation drops held audio",()=>{
 let ms=0;
 const c=context(),p=new P.StreamPlayer(c,{clock:()=>ms});
 ms=1000;p.push(pcm().slice(0,5760));
 ms=1800;p.push(pcm().slice(0,5760));
 assert.equal(c.nodes.length,0);
 p.drain();
 assert.equal(c.nodes.length,2);
 assert.equal(c.nodes[1].when,c.nodes[0].when+.24);
 const other=new P.StreamPlayer(c,{clock:()=>ms});
 ms=3000;other.push(pcm().slice(0,5760));other.cancel();other.drain();
 assert.equal(c.nodes.length,2);
});
test("short exact replay is isolated from changes to the reference",async()=>{
 const {e,workers}=engine();await e.warm(ref());
 const job=e.generate("Certainly.",()=>{});
 workers[0].emit("audio_chunk",{data:pcm()});workers[0].emit("stream_ended");await job;
 let size=0;
 assert.equal((await e.generate("Certainly.",p=>size+=p.length)).replayed,true);
 assert.equal(size,24000);
 await e.warm(ref("10","b".repeat(64)));
 assert.equal(e.replay,null);
});
test("live default ignores unconfirmed saved voices and honors a confirmed speaker",async()=>{
 const opts={bundledDefault:true,storage:storage({"alfred-clone-id":"9"}),readVoices:async()=>[record(9)],readBundled:async()=>pcm(.4),hash};
 const bundled=await P.loadReference(opts);
 assert.equal(bundled.sourceId,P.BUNDLED);
 const saved=await P.loadReference({...opts,bundledDefault:false});
 assert.equal(saved.sourceId,"9");
 assert.equal((await P.loadReference({...opts,approval:saved})).sourceId,"9");
 await assert.rejects(P.loadReference({...opts,approval:saved,readVoices:async()=>[]}),/missing/);
});
test("custom sampling repeats per phrase without sharing state with other jobs",async()=>{
 const source=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
 const scope={self:{location:{origin:"https://alfred.test"},postMessage(){}},console:{log(){}}};
 vm.createContext(scope);vm.runInContext(source,scope);
 const stream=scope.customVoiceNoise();
 const values=Array.from({length:1024},stream);
 assert.deepEqual(values,Array.from({length:1024},scope.customVoiceNoise()));
 assert.ok(values.every(x=>x>0&&x<1));
 assert.equal(new Set(values).size,1024);
 assert.match(source,/voiceName === "custom" \? customVoiceNoise\(\) : Math.random/);
});
test("complete reply stays continuous through slow chunks and the old eight-second boundary",async()=>{
 const c=context();const player=new P.StreamPlayer(c,{completeReply:true});
 for(let i=0;i<40;i++){
  player.push(new Float32Array(i%2?5760:6240).fill(.15));
  c.currentTime+=i<2?.08:1.5;
  assert.equal(c.nodes.length,0);
 }
 const done=player.drain();
 assert.equal(c.nodes.length,1);
 assert.equal(c.nodes[0].buffer.duration,10);
 assert.equal(player.underruns,0);
 c.nodes[0].onended();
 assert.equal(await done,true);
});
test("stopping a complete reply discards pending audio and stops active audio",async()=>{
 for(const started of [false,true]){
  const c=context(),player=new P.StreamPlayer(c,{completeReply:true});
  player.push(pcm());
  const done=started?player.drain():null;
  player.cancel();player.push(pcm());
  assert.equal(await (done||player.drain()),false);
  assert.equal(c.nodes.length,Number(started));
  if(started)assert.ok(c.nodes[0].stopped);
 }
});
test("network timeout expires before playback and a multi-sentence turn speaks only once",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const script=html.slice(html.indexOf("async function submitVoiceTurn"),html.indexOf("document.getElementById('owner-lock')",html.indexOf("async function submitVoiceTurn")));
 const calls=[],receipts=[],notices=[],timers=new Set();
 const reply="Very good, sir. Shall we continue?";
 const env={active:true,processing:false,turn:0,session:1,performance,AbortController,
  setTimeout:fn=>{timers.add(fn);return fn},clearTimeout:fn=>timers.delete(fn),
  AlfredSignature:{intent:()=>null},batCommand:()=>null,
  el:()=>({classList:{add(){},remove(){}}}),notice:x=>notices.push(x),
  cancelClone:()=>calls.push("cancel"),conversationAttention:{spoke(){}},voiceInitiative:null,
  brain:{respond:async(_s,_stream,_signal,onProgress)=>{onProgress?.("Very good, sir. Shall");return reply}},
  speak:async s=>{calls.push(s);for(const cb of timers)cb();return true;},
  reportRuntimeEvent:kind=>receipts.push(kind)};
 vm.runInNewContext(script,env);
 await env.submitVoiceTurn(1,async()=>"What do you suggest?");
 assert.deepEqual(calls,[reply]);
 assert.deepEqual(receipts,["turn"]);assert.equal(timers.size,0);
});

test("V15 bounded cache reuses exact generated audio across turns, expires, and never crosses voice reference changes",async()=>{
 let now=0;
 const w=new FakeWorker(),e=new P.PocketEngine({makeWorker:()=>w,clock:()=>now,timeout:1000,cacheEntries:4});
 await e.warm(ref());
 const make=async(text,seconds=1)=>{const p=e.generate(text,()=>{});w.emit("audio_chunk",{data:new Float32Array(24000*seconds).fill(.2)});w.emit("stream_ended");return p};
 await make("Right.");await make("Very good.");let seen=0;
 assert.equal((await e.generate("Right.",p=>{seen+=p.length;p.fill(0)})).replayed,true);assert.equal(seen,24000);
 await e.generate("Right.",p=>assert.ok(p.every(x=>x>.1)));
 assert.equal(w.messages.filter(m=>m.type==="generate").length,2);
 await make("Third.",8);await make("Fourth.",8);
 assert.ok(e.replies.size<=4);assert.ok([...e.replies.values()].reduce((n,r)=>n+r.seconds,0)<=16);
 now=60001;const next=e.generate("Fourth.",()=>{});w.emit("audio_chunk",{data:pcm()});w.emit("stream_ended");assert.equal((await next).replayed,undefined);
 await e.warm(ref("10","b".repeat(64)));assert.equal(e.replies.size,0);assert.equal(e.replay,null);
});

test("V16 startup shares one model load while the private reference is still resolving",async()=>{
 const worker=new FakeWorker();
 worker.postMessage=function(message){this.messages.push(message);if(message.type==="encode_voice")queueMicrotask(()=>this.emit("voice_encoded"));};
 const e=new P.PocketEngine({makeWorker:()=>worker,timeout:1000});
 const loading=e.prepare();assert.equal(e.prepare(),loading);
 const warm=e.warm(ref());assert.deepEqual(worker.messages.map(m=>m.type),["load"]);
 assert.equal(e.readyDigest,null);
 worker.emit("loaded");await Promise.all([loading,warm]);
 assert.deepEqual(worker.messages.map(m=>m.type),["load","encode_voice"]);
 assert.equal(e.readyDigest,ref().digest);
 await e.prepare();assert.equal(worker.messages.length,2);
});
test("V16 starts independent recording lookup and model initialization concurrently, then verifies the reference before encoding",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function warmOriginalVoice(){"),html.indexOf("function speakOriginal("));
 const events=[];let releaseModel,releaseRef;
 const reference=ref();
 const scope={pocketReference:null,originalWarm:null,voiceStatus:{},AlfredPocketVoice:{approved:()=>null,loadReference:()=>{events.push("reference");return new Promise(r=>releaseRef=r)}},pocketEngine:{prepare:()=>{events.push("models");return new Promise(r=>releaseModel=r)},warm:async r=>{assert.equal(r,reference);events.push("encode")}}};
 vm.createContext(scope);vm.runInContext(source,scope);
 const startup=scope.warmOriginalVoice();
 assert.deepEqual(events,["models","reference"]);
 releaseModel();await Promise.resolve();assert.equal(events.length,2);
 releaseRef(reference);await startup;
 assert.deepEqual(events,["models","reference","encode"]);
});

test("V20 only enables two-frame decode after a measured fast original voice; slow generation revokes it",async()=>{
 let now=0;const w=new FakeWorker(),e=new P.PocketEngine({makeWorker:()=>w,clock:()=>now,realtime:true,timeout:1000});
 await e.warm(ref());
 const render=async(text,ms)=>{const p=e.generate(text,()=>{});now+=ms;w.emit("audio_chunk",{data:pcm()});w.emit("stream_ended");await p;return w.messages.at(-1).data;};
 assert.equal((await render("First answer.",400)).fastStart,undefined);
 assert.equal(e.hasFastHistory(),true);
 assert.equal((await render("Second answer.",900)).fastStart,true);
 assert.equal(e.hasFastHistory(),false);
 assert.equal((await render("Third answer.",400)).fastStart,undefined);
 now+=30001;assert.equal(e.hasFastHistory(),false);
 await e.warm(ref("different","b".repeat(64)));assert.equal(e.hasFastHistory(),false);
});

test("V21 neural speculative audio remains silent until exact confirmation and is reused in order",async()=>{
 let now=0;const w=new FakeWorker(),e=new P.PocketEngine({makeWorker:()=>w,clock:()=>now,realtime:true,timeout:1000});
 await e.warm(ref());const first=e.generate("Warm answer",()=>{});now=200;w.emit("audio_chunk",{data:pcm()});w.emit("stream_ended");await first;
 assert.equal(e.hasUltraHistory(),true);
 assert.equal(e.prime("I am here, sir."),true);
 assert.equal(w.messages.at(-1).data.ultraStart,true);
 w.emit("audio_chunk",{data:new Float32Array(1920).fill(.1)});
 assert.equal(e.draft.chunks.length,1);
 const heard=[];const accepted=e.generate("I am here, sir.",p=>heard.push(p[0]));
 assert.equal(heard.length,1);
 w.emit("audio_chunk",{data:new Float32Array(1920).fill(.2)});w.emit("stream_ended");
 assert.equal((await accepted).ok,true);
 assert.equal(heard.length,2);assert.ok(heard[0]<heard[1]);
 assert.equal(w.messages.filter(m=>m.type==="generate").length,2);
});
test("V21 a revised or canceled draft cannot emit audio into the next accepted response",async()=>{
 let now=0;const w=new FakeWorker(),e=new P.PocketEngine({makeWorker:()=>w,clock:()=>now,realtime:true,timeout:1000});
 await e.warm(ref());const first=e.generate("Warm answer",()=>{});now=200;w.emit("audio_chunk",{data:pcm()});w.emit("stream_ended");await first;
 assert.equal(e.prime("Draft reply"),true);w.emit("audio_chunk",{data:pcm(.1)});
 const output=[];const accepted=e.generate("Changed reply",p=>output.push(p[0]));
 assert.equal(w.messages.at(-1).type,"stop");w.emit("audio_chunk",{data:pcm(.1)});w.emit("generation_stopped");
 await new Promise(setImmediate);assert.equal(w.messages.at(-1).data.text,"Changed reply");
 w.emit("audio_chunk",{data:pcm(.5)});w.emit("stream_ended");assert.equal((await accepted).ok,true);
 assert.deepEqual(output,[.5]);
});

test("V50 exact cached PCM is available during cancelled generation, copied and scoped to reference and TTL",async()=>{
 let now=0;const w=new FakeWorker(),e=new P.PocketEngine({makeWorker:()=>w,clock:()=>now,timeout:1000,cacheEntries:4});
 const reference=ref();await e.warm(reference);
 const first=e.generate("Exact response.",()=>{});w.emit("audio_chunk",{data:pcm()});w.emit("stream_ended");await first;
 const interrupted=e.generate("Another response.",()=>{});e.cancel();
 const cached=e.cachedPCM("Exact response.",reference.digest);assert.equal(cached[0].length,24000);cached[0].fill(0);
 assert.ok(e.cachedPCM("Exact response.",reference.digest)[0].every(x=>x>.1));
 assert.equal(e.cachedPCM("Exact response.","wrong-digest"),null);assert.equal(e.cachedPCM("Different text.",reference.digest),null);
 assert.equal(w.messages.filter(m=>m.type==="generate").length,2);
 now=60000;assert.equal(e.cachedPCM("Exact response.",reference.digest),null);
 w.emit("generation_stopped");assert.equal((await interrupted).ok,false);
});
