import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {makeConversationOptions,conversationStream} from "../alfred-core.mjs";
import "../pocket-voice-core.js";
import "../speech-queue.js";
const P=globalThis.AlfredPocketVoice;
test("V20 starts a complete main clause without splitting a list or subordinate clause",async()=>{
 const calls=[];const early=new AlfredEarlySpeech(t=>{calls.push(t);return true},{terminalBoundary:true,realtimeClause:true});
 early.update("I have checked the details, and we can proceed");
 assert.deepEqual(calls,["I have checked the details,"]);
 assert.equal(await early.finish("I have checked the details, and we can proceed."),true);
 assert.deepEqual(calls,["I have checked the details,","and we can proceed."]);
 for(const text of ["If we have checked the details, and we can proceed","I bought apples, bananas, and we can eat","I said \"I have checked the details, and we can proceed"]){
  const a=[];new AlfredEarlySpeech(t=>a.push(t),{realtimeClause:true}).update(text);assert.deepEqual(a,[]);
 }
});
test("V20 spoken opening instruction preserves memory, token budget and detailed responses",()=>{
 const turn={context:{},profile:{facts:["Project Alfred"]},history:[{role:"user",content:"Prior request"}]};
 const base={message:"Explain the design",turn,persona:"Alfred",stream:true};
 const original=makeConversationOptions(base),live=makeConversationOptions({...base,realtimeSpeech:true});
 assert.equal(live.max_tokens,original.max_tokens);assert.deepEqual(live.messages.slice(1),original.messages.slice(1));
 assert.match(live.messages[0].content,/short, meaningful complete sentence/);assert.match(live.messages[0].content,/Project Alfred/);
 assert.doesNotMatch(original.messages[0].content,/short, meaningful complete sentence/);
});
test("V20 server timing comes before text without replacing or delaying the speech-ready and DONE frames",async()=>{
 const enc=new TextEncoder(),dec=new TextDecoder();
 const stream=new ReadableStream({start(c){c.enqueue(enc.encode('data: {"response":"Very good, sir."}\n\ndata: [DONE]\n\n'));c.close();}});
 const reader=conversationStream(stream,{speechPipeline:true,timing:{contextMs:12,providerOpenMs:34}}).getReader();
 assert.match(dec.decode((await reader.read()).value),/"contextMs":12/);
 assert.match(dec.decode((await reader.read()).value),/Very good/);
 assert.match(dec.decode((await reader.read()).value),/speechReady/);
 assert.match(dec.decode((await reader.read()).value),/DONE/);
});
test("V20 earlier scheduling after proven fast history; slow or unknown paths keep reserve",()=>{
 function run(fastHistory,secondMs){
  let now=0,first=null;
  const c={currentTime:0,destination:{},createBuffer(_,n,rate){const pcm=new Float32Array(n);return {duration:n/rate,getChannelData:()=>pcm}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
  const p=new P.StreamPlayer(c,{stable:true,adaptiveStart:true,fastHistory,lead:.015,clock:()=>now,onFirst:t=>first=t});
  now=220;c.currentTime=.22;p.push(new Float32Array(3840).fill(.1));
  now+=secondMs;c.currentTime=now/1000;p.push(new Float32Array(3840).fill(.1));
  const at=first;p.cancel();return at;
 }
 assert.equal(run(false,40),null);assert.equal(run(true,180),null);
 assert.ok(Math.abs(run(true,40)-.275)<1e-9);
});
test("V20 same neural model only changes initial batch sizes after proven throughput",async()=>{
 const scope={self:{location:{origin:"https://alfred.test"},postMessage(){}},console:{log(){}}};
 vm.runInNewContext(await readFile(new URL("../inference-worker.js",import.meta.url),"utf8"),scope);
 assert.equal(scope.playbackDecodeThreshold(true,true,0,true),2);
 assert.equal(scope.playbackDecodeThreshold(true,true,0,false),3);
 assert.equal(scope.playbackDecodeThreshold(true,false,0,true),3);
});
