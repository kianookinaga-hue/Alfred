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
 const player=new P.StreamPlayer(c,{onFirst:()=>first++,tempo:1,prebuffer:0});
 player.push(new Float32Array(5760).fill(.2));assert.equal(first,1);assert.equal(c.nodes.length,1);assert.equal(c.nodes[0].when,10.35);
 player.push(new Float32Array(1920).fill(.2));assert.ok(Math.abs(c.nodes[1].when-10.59)<1e-8);
 const drained=player.drain();player.cancel();assert.equal(await drained,false);assert.ok(c.nodes.every(n=>n.stopped));
});
test("release routes all spoken replies exclusively to Pocket Voice",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const assets=await readFile(new URL("../.assetsignore",import.meta.url),"utf8");
 const worker=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
 assert.match(html,/function currentVoiceProvider\(\)/);
 assert.match(html,/selectedMossProfile\(\)\?"moss":"local"/);
 assert.doesNotMatch(html,/<option value="elevenlabs">/);
 assert.match(html,/id="test-original-voice"/);
 assert.match(html,/id="approve-original-voice" hidden/);
 assert.match(html,/return speakOriginal\(t,cloneEpoch\)/);
 assert.doesNotMatch(html,/fastSpeechQueue\.enqueueReply\(/);
 assert.match(assets,/!\/pocket-voice-core\.js/);
 assert.match(worker,/emit\("generation_stopped"\)/);
 assert.match(html,/new Worker\("\.\/inference-worker\.js\?v=56"\)/);
});

test("ordinary replies use the local engine without a confirmation and never retry through ElevenLabs",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf('function speak(t,previousText='),html.indexOf('let greetingStarted='));
 let calls=[],muted=false,fail=false;
 const scope={latestSpeech:"",holding:false,cloneEpoch:7,localStorage:{getItem:()=>muted?"1":null},
  unlockCloneAudio:()=>calls.push("unlock"),currentVoiceProvider:()=>"local",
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
  pocketEngine:{prepare:async()=>{},warm:async r=>warms.push(r)}};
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
 const threshold=scope.playbackDecodeThreshold;
 assert.equal(threshold(true,true,0),3);assert.equal(threshold(false,true,.2),3);
 assert.equal(threshold(false,true,.8),6);assert.equal(threshold(false,true,1.3),12);
 assert.equal(threshold(false,false,0),12);
});

test("faster PCM shortens speech without resampling pitch or losing boundary samples",()=>{
 const input=Float32Array.from({length:24000},(_,i)=>.6*Math.sin(2*Math.PI*137*i/24000));
 const result=P.fasterPCM(input);
 assert.equal(result.length,Math.round(input.length/1.1));
 assert.equal(result[0],input[0]);assert.equal(result.at(-1),input.at(-1));
 assert.ok(result.every(x=>Number.isFinite(x)&&Math.abs(x)<=.601));
 // Fundamental remains close to 137 Hz rather than rising to 150.7 Hz.
 let crossings=0;for(let i=1;i<result.length;i++)if(result[i-1]<=0&&result[i]>0)crossings++;
 assert.ok(Math.abs(crossings*24000/result.length-137)<4);
 assert.equal(P.fasterPCM(input,1),input);
 const short=input.slice(0,1000);assert.equal(P.fasterPCM(short),short);
 const silence=new Float32Array(6000);assert.equal(P.fasterPCM(silence),silence);
});
test("faster speech keeps scheduling lead, continuous boundaries, and falls back on thin buffers",async()=>{
 const c=context();const player=new P.StreamPlayer(c,{prebuffer:0,tempo:P.SPEECH_TEMPO});
 const pcm=new Float32Array(5760).fill(.2);
 player.push(pcm);
 const compressed=Math.round(pcm.length/1.1)/24000;
 assert.equal(c.nodes[0].when,10.35);
 assert.ok(Math.abs(player.next-(10.35+compressed))<1e-8);
 player.push(pcm);
 assert.ok(Math.abs(c.nodes[1].when-(10.35+compressed))<1e-8);
 c.currentTime=player.next-.1;
 const at=player.next;player.push(pcm);
 assert.equal(c.nodes[2].when,at);assert.ok(Math.abs(player.next-at-.24)<1e-8);
 assert.equal(player.underruns,0);
 const drained=player.drain();player.cancel();assert.equal(await drained,false);
});

test("quality player buffers three chunks, schedules native rate and recovers with one buffer refill",async()=>{
 const c=context();const p=new P.StreamPlayer(c);const pcm=new Float32Array(5760).fill(.2);
 p.push(pcm);p.push(pcm);assert.equal(c.nodes.length,0);
 p.push(pcm);assert.equal(c.nodes.length,3);
 assert.equal(c.nodes[0].when,10.35);
 assert.ok(Math.abs(c.nodes[1].when-10.59)<1e-8);
 assert.ok(Math.abs(c.nodes[2].when-10.83)<1e-8);
 c.currentTime=p.next+.04;p.push(pcm);p.push(pcm);
 assert.equal(c.nodes.length,3);assert.equal(p.underruns,1);
 p.push(pcm);assert.equal(c.nodes.length,6);assert.equal(p.underruns,1);
 const drained=p.drain();p.cancel();assert.equal(await drained,false);
});
test("short replies flush on drain, and cancellation discards buffered audio",async()=>{
 const c=context(), p=new P.StreamPlayer(c);p.push(new Float32Array(1920).fill(.2));
 assert.equal(c.nodes.length,0);const done=p.drain();assert.equal(c.nodes.length,1);
 c.nodes[0].onended();assert.equal(await done,true);
 const q=new P.StreamPlayer(c);q.push(new Float32Array(1920).fill(.2));q.cancel();
 assert.equal(await q.drain(),false);assert.equal(c.nodes.length,1);
});
test("quality player uses one shared modest volume mastering chain and disconnects on cancel",()=>{
 const c=context();let gainCalls=0,compCalls=0;
 const gain={gain:{},connect(n){this.target=n},disconnect(){this.disconnected=true}};
 const comp={threshold:{},knee:{},ratio:{},attack:{},release:{},connect(n){this.target=n},disconnect(){this.disconnected=true}};
 c.createGain=()=>{gainCalls++;return gain};c.createDynamicsCompressor=()=>{compCalls++;return comp};
 const p=new P.StreamPlayer(c);const pcm=new Float32Array(5760).fill(.2);
 p.push(pcm);p.push(pcm);p.push(pcm);p.push(pcm);
 assert.equal(gainCalls,1);assert.equal(compCalls,1);assert.equal(gain.gain.value,1.18);
 assert.equal(gain.target,comp);assert.equal(comp.target,c.destination);
 p.cancel();assert.ok(gain.disconnected&&comp.disconnected);
});

test("quality preset trades startup delay for fewer gaps on a reproducible uneven decoder trace",()=>{
 const arrivals=[0,.5,.92,1.33,1.49,1.62,1.83,2.04,2.17,2.4,2.61,2.78];
 const run=options=>{
  const c=context();const p=new P.StreamPlayer(c,options);
  for(const t of arrivals){c.currentTime=10+t;p.push(new Float32Array(5760).fill(.2));}
  p.flush();const result={gaps:p.underruns,count:c.nodes.length,start:c.nodes[0].when-10};p.cancel();return result;
 };
 const fast=run({prebuffer:0,tempo:P.SPEECH_TEMPO}), quality=run({});
 assert.equal(fast.gaps,1);assert.equal(quality.gaps,0);
 assert.equal(quality.count,fast.count);assert.equal(quality.count,arrivals.length);
 assert.ok(quality.start>fast.start);
});


