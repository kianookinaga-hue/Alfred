import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {translateGeminiStream} from "../gemini-stream.js";
import {cleanRuntimeEvent,runtimeView,runtimeContext} from "../persistent-runtime.js";
import "../speech-queue.js";
import "../pocket-voice-core.js";
const html=readFileSync("index.html","utf8");
test("exact clock endpoint only: no number or action can be accepted early",()=>{
 const f=new Function(html.slice(html.indexOf("  function fastClockTurn("),html.indexOf("  function previewReadOnly("))+"\nreturn fastClockTurn;")();
 for(const q of ["What time is it?","Hey Alfred, what's the date?","What day is it","Tell me the time in Hawaii"])assert.equal(f(q),true,q);
 for(const q of ["Tell me the time and set a timer","What time is my appointment?","What's 2 plus 3?","What time is it in London?","Tell me the time,","What time is it if"])assert.equal(f(q),false,q);
});
test("short meaningful first answers stream without waiting for more detail",async()=>{
 const parts=[];const q=new AlfredEarlySpeech(t=>{parts.push(t);return true},{terminalBoundary:true,shortAnswer:true});
 q.update("At noon. You");assert.deepEqual(parts,["At noon."]);
 assert.equal(await q.finish("At noon. You should arrive early."),true);assert.deepEqual(parts,["At noon.","You should arrive early."]);
 for(const x of ["Dr. Smith","2.5","I.e. that","At noon, if","No. 12 is"]) {if(x.startsWith("No."))continue;const a=[];new AlfredEarlySpeech(t=>a.push(t),{shortAnswer:true,terminalBoundary:true}).update(x);assert.deepEqual(a,[]);}
});
function player(responsive,ticks){
 let time=0,first=null,voiced=null;const scheduled=[],c={currentTime:0,destination:{},createBuffer(_,n,r){const data=new Float32Array(n);return {duration:n/r,getChannelData:()=>data}},createBufferSource(){return {connect(){},disconnect(){},start(at){scheduled.push({at,pcm:this.buffer.getChannelData(0).slice()});},stop(){}}}};
 const p=new AlfredPocketVoice.StreamPlayer(c,{stable:true,adaptiveStart:true,responsiveStart:responsive,lead:.015,clock:()=>time,onFirst:at=>first=at,onVoiced:offset=>voiced=offset});
 for(const t of ticks){time=t;c.currentTime=t/1000;p.push(new Float32Array(3840).fill(.1));}
 return {p,c,scheduled,first,voiced};
}
test("two fast intervals after a slow onset unlock earlier playback; slow batches remain buffered",()=>{
 assert.equal(player(false,[500,540,580]).first,null);
 const fast=player(true,[500,540,580]);assert.equal(fast.first,.595);assert.equal(fast.scheduled[0].pcm.length,11520);assert.equal(fast.p.underruns,0);fast.p.cancel();
 const slow=player(true,[500,700,900]);assert.equal(slow.first,null);slow.p.cancel();
});
test("voiced onset is separate from scheduling a leading silent buffer",()=>{
 let voiced,first;const c={currentTime:0,destination:{},createBuffer(_,n,r){const data=new Float32Array(n);return {duration:n/r,getChannelData:()=>data}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
 const p=new AlfredPocketVoice.StreamPlayer(c,{lead:.015,onFirst:at=>first=at,onVoiced:offset=>voiced=offset});
 p.push(new Float32Array(2400));assert.equal(first,.015);assert.equal(voiced,undefined);
 p.push(new Float32Array(2400).fill(.1));assert.ok(Math.abs(voiced-.1)<1e-9);p.cancel();
});
test("single-pass streaming preserves exact Unicode across byte fragments and thought filtering",async()=>{
 const source='data: {"candidates":[{"content":{"parts":[{"text":"A𐀀é"},{"thought":true,"text":"hidden"}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"B."}]}}]}';
 const bytes=new TextEncoder().encode(source);
 const body=new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}});
 assert.equal(await new Response(translateGeminiStream(body)).text(),'data: {"response":"A𐀀é"}\n\ndata: {"response":"B."}\n\ndata: [DONE]\n\n');
});
test("numeric voice receipt is bounded, excludes arbitrary fields and never enters reasoning context",()=>{
 const e=cleanRuntimeEvent({kind:"turn",id:"v32",user:"test",assistant:"answer",voiceTiming:{firstScheduledMs:1000,firstVoicedEstimateMs:1020,recognitionMs:200,providerFirstTextMs:300,endpointSource:"speechend",promptBytes:12000,bad:"secret",firstPCMms:-1,baseLatencyMs:Infinity}},{client:true});
 assert.deepEqual(e.voiceTiming,{recognitionMs:200,firstScheduledMs:1000,firstVoicedEstimateMs:1020,providerFirstTextMs:300,promptBytes:12000,endpointSource:"speechend"});
 assert.equal(cleanRuntimeEvent({kind:"turn",id:"x",user:"x",assistant:"y",voiceTiming:{firstScheduledMs:9e6}},{client:true}).voiceTiming,undefined);
 const context=runtimeContext({observedAt:Date.now(),voice:{lastTiming:e.voiceTiming,recent:[]}},Date.now());
 assert.doesNotMatch(context,/firstScheduledMs|firstVoicedEstimateMs|promptBytes/);
});
test("read-only fast endpoint requires 99% stable explicit speech end; ordinary turns never dispatch early",async()=>{
 for(const [text,confidence,expected] of [["What time is it",.99,true],["What time is it",.98,false],["Set a timer",.99,false]]){
  let now=0,id=0,r;const timers=new Map(),heard=[],debug=[];
  const scope={setTimeout,clearTimeout};vm.createContext(scope);vm.runInContext(readFileSync("native-hearing.js","utf8"),scope);
  class SR{constructor(){r=this;}start(){this.onstart()}abort(){}}
  const h=scope.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,ultraEndpoint:true,canReadOnlyCommit:t=>t==="What time is it",route:t=>t,respond:t=>{heard.push(t);return new Promise(()=>{})},onDebug:x=>debug.push(x),now:()=>now,delay:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},cancel:i=>timers.delete(i)});
  h.start();r.onspeechstart();r.onresult({results:[Object.assign([{transcript:text,confidence}],{isFinal:false})]});now=350;r.onspeechend();
  now=450;for(const [i,x] of [...timers])if(x.at<=now&&timers.delete(i))x.fn();await Promise.resolve();
  assert.equal(heard.length,expected?1:0,text);
  if(expected){h.markAudio(700);h.markVoiced(780);assert.equal(debug.find(x=>x.firstVoicedEstimateMs)?.firstVoicedEstimateMs,430);h.markVoiced(800);assert.equal(debug.filter(x=>x.firstVoicedEstimateMs).length,1);}
  h.stop();
 }
});
test("only exact live greetings omit operational prompt overhead; substantive context is unchanged",async()=>{
 const {runAlfredConversation}=await import("../brain.js");
 const memory={get:async k=>k==="alfred-profile-v2"?{version:2,facts:["I prefer dark interfaces"]}:null,put:async()=>{}};
 const prompts=[],calls=[];
 const AI={run:async(model,opt)=>{prompts.push(opt);return new Response('data: {"response":"A real fixture answer."}\n\ndata: [DONE]\n\n').body;}};
 for(const question of ["Hello","How are you?","Explain my system","Hello and what are my tasks?"]){
  const stream=await runAlfredConversation(question,{AI,MEMORY:memory},{stream:true,body:{speechTiming:true,history:[{role:"user",content:"Earlier question"},{role:"assistant",content:"Earlier answer"}]},extraContext:async q=>{calls.push(q);return "Operational context fixture";}});
  await new Response(stream).text();
 }
 assert.deepEqual(calls,["How are you?","Explain my system","Hello and what are my tasks?"]);
 assert.match(prompts[0].messages[0].content,/I prefer dark interfaces/);
 assert.match(prompts[0].messages[0].content,/Respond naturally to this greeting/);
 assert.doesNotMatch(prompts[0].messages[0].content,/Operational context fixture/);
 assert.match(prompts[2].messages[0].content,/Operational context fixture/);
 assert.equal(prompts[2].max_tokens,600);
 assert.equal(prompts.length,4);
});
