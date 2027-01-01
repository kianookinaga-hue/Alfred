import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {confirmedSpeechReply} from "../alfred-core.mjs";
import "../speech-queue.js";
import "../pocket-voice-core.js";
const P=globalThis.AlfredPocketVoice;

function legacy(message,stream,speechTiming,history,facts){
 const payload={message,stream,speechPipeline:stream,speechTiming,history:history.slice(-12).map(item=>({role:item.role,content:String(item.content||"").slice(0,1500)})),memory:facts.slice(-100).filter(f=>typeof f?.content==="string").map(f=>({content:f.content.slice(0,160)}))};
 let body=JSON.stringify(payload);
 while(body.length>24000&&payload.history.length){payload.history.shift();body=JSON.stringify(payload);}
 while(body.length>24000&&payload.memory.length){payload.memory.shift();body=JSON.stringify(payload);}
 return body;
}
test("V31 exact precomputed payload, including escaped JSON and size-bound history pruning",()=>{
 const A=AlfredVoicePayload;
 for(const n of [0,1,12,100,200]){
  const history=Array.from({length:n},(_,i)=>({role:i%2?"assistant":"user",content:('a\\"\n𐀀'+i).repeat(300)}));
  const facts=Array.from({length:n},(_,i)=>({content:('fact\\"\n𐀀'+i).repeat(100)}));
  const snapshot=A.prepare(history,facts);
  for(const [stream,timing] of [[true,true],[false,false],[true,false]])assert.equal(A.build("New \"message\"",stream,timing,snapshot),legacy("New \"message\"",stream,timing,history,facts));
 }
});
test("V31 action receipt is audible before the existing save finishes, with no duplicate write",async()=>{
 let release,calls=0;
 const r=confirmedSpeechReply("Saved the note.",()=>{calls++;return new Promise(resolve=>release=resolve);},{action:{type:"timer"}});
 const reader=r.body.getReader(),dec=new TextDecoder();
 const read=async()=>dec.decode((await reader.read()).value);
 assert.match(await read(),/Saved the note/);
 assert.match(await read(),/speechReady/);
 let done=false;const tail=read().then(x=>{done=true;return x});
 await Promise.resolve();assert.equal(done,false);
 release();assert.match(await tail,/\[DONE\]/);assert.equal(calls,1);
});
test("V31 cancellation does not repeat or undo the already confirmed receipt",async()=>{
 let release,calls=0;
 const response=confirmedSpeechReply("Confirmed.",()=>{calls++;return new Promise(r=>release=r)});
 const reader=response.body.getReader();await reader.read();const cancelled=reader.cancel();release();await cancelled;assert.equal(calls,1);
});
test("V31 complete first clause may start at a dash, without cutting subordinate/quoted/list fragments",async()=>{
 const a=[];const early=new AlfredEarlySpeech(t=>{a.push(t);return true},{ultraClause:true,terminalBoundary:true});
 early.update("I have checked the details — and we can proceed");
 assert.deepEqual(a,["I have checked the details —"]);
 assert.equal(await early.finish("I have checked the details — and we can proceed."),true);
 assert.deepEqual(a,["I have checked the details —","and we can proceed."]);
 for(const s of ["If I have checked the details — and we can proceed","I have apples, pears and berries — and we can eat","I said \"I have checked the details — and we can proceed"]){
  const calls=[];new AlfredEarlySpeech(t=>calls.push(t),{ultraClause:true}).update(s);assert.deepEqual(calls,[]);
 }
});
function endpoint({text="Hey Alfred",confidence=.99,stable=350,ultra=true,change=false}={}){
 const scope={setTimeout,clearTimeout};vm.createContext(scope);vm.runInContext(readFileSync("native-hearing.js","utf8"),scope);
 let clock=0,seq=0,r,events=[],commits=[],timers=new Map();
 class SR{constructor(){r=this;}start(){this.onstart();}abort(){}}
 const e=scope.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,ultraEndpoint:ultra,canFastCommit:s=>s==="Hey Alfred",route:s=>s,respond:s=>{commits.push(s);return new Promise(()=>{})},now:()=>clock,onDebug:x=>events.push(x),delay:(f,ms)=>{timers.set(++seq,{f,at:clock+ms});return seq},cancel:i=>timers.delete(i)});
 const advance=t=>{for(const [i,j] of [...timers].sort((a,b)=>a[1].at-b[1].at))if(j.at<=t&&timers.delete(i)){clock=j.at;j.f();}clock=t;};
 const result=(t,final=false,c=confidence)=>r.onresult({results:[Object.assign([{transcript:t,confidence:c}],{isFinal:final})]});
 e.start();r.onspeechstart();result(text);advance(stable);r.onspeechend();
 if(change){advance(stable+50);result("Hey Alfred set a timer");}
 advance(stable+100);return {e,events,commits,advance,result,stable};
}
test("V31 100ms endpoint limited to stable 99% exact greeting and explicit endpoint",async()=>{
 const h=endpoint();await Promise.resolve();assert.deepEqual(h.commits,["Hey Alfred"]);assert.equal(h.events.find(x=>x.commitReason).recognitionMs,100);h.e.stop();
 for(const opts of [{confidence:.98},{stable:250},{ultra:false},{text:"Hey Alfred set a timer"},{change:true}]){
  const x=endpoint(opts);await Promise.resolve();assert.equal(x.commits.length,0);x.e.stop();
 }
});
function player({history=true,instant=true,elapsed=40,samples=3840}={}){
 let clock=0,first=null;const c={currentTime:0,destination:{},createBuffer(_,n,rate){const pcm=new Float32Array(n);return {duration:n/rate,getChannelData:()=>pcm}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
 const p=new P.StreamPlayer(c,{stable:true,adaptiveStart:true,ultraHistory:history,instantStart:instant,lead:.015,clock:()=>clock,onFirst:t=>first=t});
 clock=elapsed;c.currentTime=clock/1000;p.push(new Float32Array(samples).fill(.1));p.cancel();return first;
}
test("V31 fast current 160ms batch and exact proven voice can play without waiting for a second batch",()=>{
 assert.equal(player(),.055);for(const opts of [{history:false},{instant:false},{elapsed:60},{samples:1920}])assert.equal(player(opts),null);
});
test("V31 accepted receipt persistence is registered once even if the client disconnects",async()=>{
 let release,calls=0,tracked;
 const response=confirmedSpeechReply("Confirmed.",()=>{calls++;return new Promise(r=>release=r)},{},p=>tracked=p);
 const reader=response.body.getReader();await reader.read();const cancel=reader.cancel();assert.equal(calls,1);assert.ok(tracked);release();await tracked;await cancel;
});
test("V31 high-confidence sustained barge-in interrupts sooner without routing interim commands",async()=>{
 const scope={setTimeout,clearTimeout};vm.createContext(scope);vm.runInContext(readFileSync("native-hearing.js","utf8"),scope);
 let r,clock=0,interrupts=0,spoken=[];class SR{constructor(){r=this;}start(){this.onstart();}abort(){}}
 const e=scope.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,ultraEndpoint:true,route:t=>t,respond:t=>{spoken.push(t);return new Promise(()=>{})},onInterrupt:()=>interrupts++,now:()=>clock});
 const result=(t,fin=false,c=.99)=>r.onresult({results:[Object.assign([{transcript:"Hello",confidence:1}],{isFinal:true}),Object.assign([{transcript:t,confidence:c}],{isFinal:fin})]});
 e.start();r.onresult({results:[Object.assign([{transcript:"Hello",confidence:1}],{isFinal:true})]});await Promise.resolve();
 result("Actually tell me");clock=79;result("Actually tell me more");assert.equal(interrupts,0);clock=80;result("Actually tell me more");assert.equal(interrupts,1);assert.deepEqual(spoken,["Hello"]);
 result("Actually tell me more",true);await Promise.resolve();assert.deepEqual(spoken,["Hello","Actually tell me more"]);e.stop();
});
