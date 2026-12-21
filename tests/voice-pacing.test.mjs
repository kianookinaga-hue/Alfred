import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import "../pocket-voice-core.js";
const {StreamPlayer}=globalThis.AlfredPocketVoice;
const workerSource=readFileSync(new URL("../inference-worker.js",import.meta.url),"utf8");
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const RATE=24000,FRAME=1920;
function fakeAudio(clock){
 const scheduled=[],nodes=[];
 const c={get currentTime(){return clock.ms/1000},destination:{},
  createBuffer(_channels,n,rate){const data=new Float32Array(n);return {duration:n/rate,data,getChannelData:()=>data};},
  createBufferSource(){const node={connect(){},disconnect(){},start(at){scheduled.push({at,end:at+this.buffer.duration,pcm:this.buffer.data});nodes.push(this)},stop(){this.onended?.()}};return node;}};
 return {c,scheduled,finish(){for(const n of nodes.splice(0))n.onended?.();}};
}
const flatten=chunks=>{const total=new Float32Array(chunks.reduce((n,c)=>n+c.length,0));let pos=0;for(const c of chunks){total.set(c,pos);pos+=c.length;}return total;};
const closeEnough=(a,b)=>Math.abs(a-b)<1e-8;
function fixture({legacy=false,frameMs=30,decodeFixedMs=35,decodePerFrameMs=6,preparationMs=80,frameCount=24}={}){
 const clock={ms:0},a=fakeAudio(clock),player=new StreamPlayer(a.c,legacy?{adaptive:true}:{adaptive:true,paceAware:true,lead:.18,prebuffer:.48});
 let step=0,decoded=0,calls=0,frames=[],chunks=[],firstPcmMs=null;
 player.beginSegment();
 class Tensor {constructor(dtype,data,dims){Object.assign(this,{dtype,data,dims});}}
 const fake={Tensor};
 const sessions={
  text:{outputNames:["embedding"],async run(){clock.ms+=preparationMs;return {embedding:new Tensor("float32",new Float32Array(1),[1,1,1])};}},
  autoregressive:{async run(x){if(x.sequence.dims[1]===0)return {};
   clock.ms+=frameMs*.6;
   return {conditioning:{},eos_logit:{data:[step++===frameCount-2?0:-10]}};}},
  flow:{async run(){clock.ms+=frameMs*.4;return {flow_dir:{data:new Float32Array(32)}};}},
  decoder:{outputNames:["audio"],async run(x){
   const n=x.latent.dims[1];calls++;frames.push(n);clock.ms+=decodeFixedMs+decodePerFrameMs*n;
   const out=new Float32Array(n*FRAME);
   for(let i=0;i<n;i++){out.fill((++decoded)/100,out.length-n*FRAME+i*FRAME,(i+1)*FRAME);}
   return {audio:{data:out}};
  }}
 };
 const ctx=vm.createContext({self:{location:{origin:"https://research.invalid"},postMessage(m){
  if(m.type==="audio_chunk"){if(firstPcmMs===null)firstPcmMs=clock.ms;chunks.push({data:m.data,metrics:m.metrics});player.push(m.data,m.metrics);}
 }},navigator:{userAgent:"test"},console,performance:{now:()=>clock.ms},setTimeout:fn=>{fn();return 0},clearTimeout(){},Float32Array,BigInt64Array,Map,fixtureSessions:sessions,fakeRuntime:fake});
 vm.runInContext(workerSource,ctx);
 vm.runInContext(`
 runtime=fakeRuntime;bundleMetadata={flow_lm_state_manifest:[],mimi_state_manifest:[]};
 tokenizerProcessor={encodeIds:()=>[1]};
 textConditionerSession=fixtureSessions.text;flowLmMainSession=fixtureSessions.autoregressive;
 flowLmFlowSession=fixtureSessions.flow;mimiDecoderSession=fixtureSessions.decoder;
 stTensors=[{s:{},t:{}}];voiceConditioningCache.set("custom",{});isGenerating=true;
 `,ctx);
 if(legacy)vm.runInContext('playbackDecodeThreshold=(first,low,buffered)=>first?3:!low?12:buffered<.6?3:buffered<1.2?6:12;',ctx);
 return {async run(){
  await vm.runInContext('runGenerationPipeline("custom",["Test."],1,true)',ctx);
  if(!legacy)player.endSegment();
  const generationMs=clock.ms,done=player.drain();a.finish();assert.equal(await done,true);
  assert.equal(decoded,frameCount);assert.equal(chunks.filter(c=>c.metrics.chunkEnd).length,1);
  return {generationMs,firstMs:Math.round(player.firstAt*1000),firstPcmMs,calls,frames,gaps:player.underruns,mode:player.paceMode,generated:flatten(chunks.map(c=>c.data)),scheduled:flatten(a.scheduled.map(x=>x.pcm)),sources:a.scheduled};
 }};
}
test("new batching runs the real worker loop with fewer decoder calls and identical output on a fast simulated producer",async()=>{
 const before=await fixture({legacy:true}).run(),after=await fixture().run();
 assert.ok(after.calls<before.calls,JSON.stringify({before:before.frames,after:after.frames}));
 assert.ok(after.generationMs<before.generationMs);
 assert.ok(after.firstMs<before.firstMs);
 assert.equal(after.gaps,0);
 assert.deepEqual(after.generated,before.generated);
 assert.deepEqual(after.scheduled,after.generated);
 assert.ok(after.sources.every((s,i)=>!i||closeEnough(s.at,after.sources[i-1].end)));
 console.log("FAST TRACE",{legacy:{firstMs:before.firstMs,decodeCalls:before.calls,generationMs:before.generationMs,gaps:before.gaps},candidate:{firstMs:after.firstMs,decodeCalls:after.calls,generationMs:after.generationMs,gaps:after.gaps}});
});
test("slow real-worker trace buffers neural segment, preserving PCM and avoiding intra-segment stalls",async()=>{
 const timing={frameMs:145,decodeFixedMs:70,decodePerFrameMs:10};
 const before=await fixture({...timing,legacy:true}).run(),after=await fixture(timing).run();
 assert.ok(before.gaps>0);assert.equal(after.gaps,0);
 assert.equal(after.mode,"buffered");assert.ok(after.generationMs<before.generationMs);
 assert.deepEqual(after.generated,before.generated);
 assert.deepEqual(after.scheduled,after.generated);
 assert.equal(after.sources.length,1);
 console.log("SLOW TRACE",{legacy:{firstMs:before.firstMs,decodeCalls:before.calls,generationMs:before.generationMs,gaps:before.gaps},candidate:{firstMs:after.firstMs,decodeCalls:after.calls,generationMs:after.generationMs,gaps:after.gaps}});
});
test("one slow first chunk does not force buffered mode when the next chunk arrives quickly",async()=>{
 const clock={ms:0},a=fakeAudio(clock),p=new StreamPlayer(a.c,{adaptive:true,paceAware:true,lead:.18,prebuffer:.48});
 const pcm=new Float32Array(6*FRAME).fill(.1);
 p.beginSegment();clock.ms=1500;p.push(pcm);assert.equal(p.first,false);
 clock.ms=1600;p.push(pcm);assert.equal(p.first,true);assert.equal(p.paceMode,"streaming");
 p.endSegment();const d=p.drain();a.finish();assert.equal(await d,true);assert.equal(p.underruns,0);
});
test("short final segment flushes without waiting for a larger buffer or altering samples",async()=>{
 const clock={ms:0},a=fakeAudio(clock),p=new StreamPlayer(a.c,{paceAware:true,lead:.18,prebuffer:.48});
 const pcm=new Float32Array(FRAME*2).fill(.08);
 p.beginSegment();clock.ms=1300;p.push(pcm,{chunkEnd:true});assert.equal(p.first,true);
 assert.deepEqual(a.scheduled[0].pcm,pcm);
 p.endSegment();const d=p.drain();a.finish();assert.equal(await d,true);
});
test("cancellation discards held audio and cannot start a pending segment",async()=>{
 const clock={ms:0},a=fakeAudio(clock),p=new StreamPlayer(a.c,{paceAware:true,lead:.18,prebuffer:.48});
 const pcm=new Float32Array(6*FRAME).fill(.2);p.beginSegment();clock.ms=1400;p.push(pcm);
 p.cancel();p.endSegment();assert.equal(a.scheduled.length,0);assert.equal(await p.drain(),false);
});
test("only the original local reply path uses the new pace-aware setting; no voice model swap",()=>{
 assert.match(html,/paceAware:!dedicated/);assert.match(html,/player\.beginSegment\(\)/);assert.match(html,/player\.endSegment\(\)/);
 assert.match(workerSource,/flow_lm_main_int8\.onnx/);assert.match(workerSource,/mimi_decoder_int8\.onnx/);
 assert.match(workerSource,/chunkEnd,\s*chunkStart/);
});
function workerContext(navigator={userAgent:"test"}){
 const ctx=vm.createContext({self:{location:{origin:"https://research.invalid"},postMessage(){}},navigator,console,Uint8Array,Float32Array,Map});
 vm.runInContext(workerSource,ctx);return ctx;
}
test("interactive original voice may start with a complete short sentence without changing words",()=>{
 const ctx=workerContext();vm.runInContext('tokenizerProcessor={encodeIds:s=>s.trim().split(/\\s+/),decodeIds:ids=>ids.join(" ")};bundleMetadata={};',ctx);
 const original="Good evening, Kiano. I am here. How may I help you?";
 ctx.original=original;
 const interactive=vm.runInContext('splitIntoBestSentences(original,{interactive:true}).chunks',ctx);
 assert.equal(interactive[0],"Good evening, Kiano.");assert.equal(Array.from(interactive).join(" "),original);
 const normal=vm.runInContext('splitIntoBestSentences(original).chunks',ctx);
 assert.equal(normal.length,1);assert.equal(normal[0],original);
 ctx.original="Dr. Wilson is waiting for us.";
 const abbreviation=vm.runInContext('splitIntoBestSentences(original,{interactive:true}).chunks',ctx);
 assert.equal(Array.from(abbreviation).join(" "),ctx.original);
});
test("mobile basic graph optimization retries original low-memory profile only on a session rejection",async()=>{
 const ctx=workerContext({userAgent:"iPhone"});
 const calls=[];const bytes=new Uint8Array([1,2,3]);ctx.modelBytes=bytes;
 ctx.fakeRuntime={InferenceSession:{async create(data,opts){assert.equal(data,bytes);calls.push({...opts});if(calls.length===1)throw Error("optimization rejected");return {ready:true};}}};
 vm.runInContext('runtime=fakeRuntime',ctx);
 const result=await vm.runInContext('createVoiceSession(modelBytes)',ctx);
 assert.equal(result.ready,true);assert.deepEqual(calls.map(x=>x.graphOptimizationLevel),["basic","disabled"]);
 assert.ok(calls.every(x=>x.enableCpuMemArena===false&&x.enableMemPattern===false&&x.executionProviders[0]==="wasm"));
});
test("desktop model optimization stays unchanged and failed loads are not retried silently",async()=>{
 const ctx=workerContext({userAgent:"Chrome"});
 let calls=0;ctx.modelBytes=new Uint8Array(1);
 ctx.fakeRuntime={InferenceSession:{async create(data,opts){calls++;assert.equal(opts.graphOptimizationLevel,"all");throw Error("bad model");}}};
 vm.runInContext('runtime=fakeRuntime',ctx);
 await assert.rejects(vm.runInContext('createVoiceSession(modelBytes)',ctx),/bad model/);assert.equal(calls,1);
});
