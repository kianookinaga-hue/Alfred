import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const {createUtteranceDetector,createConversationAttention}=new Function(readFileSync("voice-capture.js","utf8")+";return {createUtteranceDetector,createConversationAttention}")();
for(const rate of [16000,44100,48000]){
 test("responsive microphone retains quiet speech, natural pauses and faster endpoint at "+rate,()=>{
  const size=rate>=32000?1024:512,dt=size/rate;
  const signal=(n,amp)=>Float32Array.from({length:size},(_,i)=>amp*(.8+.2*Math.sin(n*.61))*Math.sin(i*.23));
  const d=createUtteranceDetector(rate,{responsive:true});
  let result=null;
  const feed=(seconds,amp)=>{for(let i=0;i<Math.ceil(seconds/dt);i++){const r=d.push(signal(i,amp));if(r)result=r;}};
  feed(.28,.0002);feed(.32,.0048);feed(.28,.0002);
  assert.equal(result,null,"mid-sentence pause must not end the utterance");
  feed(.30,.0048);
  let waited=0;while(!result&&waited<1){result=d.push(signal(0,.0002));waited+=dt;}
  assert.ok(result,"quiet speech must be captured");
  assert.ok(waited>=.48&&waited<.56,"short speech finalizes around 500 ms instead of 650 ms");
  assert.ok(result.some(f=>f.some(x=>Math.abs(x)>.003)),"original quiet samples preserved");
 });
 test("responsive detector ignores steady fan but hears speech above it at "+rate,()=>{
  const size=rate>=32000?1024:512,dt=size/rate,d=createUtteranceDetector(rate,{responsive:true});let seed=47,results=[];
  const feed=(seconds,talk)=>{for(let i=0;i<Math.ceil(seconds/dt);i++){
   const frame=Float32Array.from({length:size},(_,j)=>{seed=seed*16807%2147483647;return (seed/2147483647-.5)*3.464*.012+(talk?(.023+.016*Math.sin(i*.7))*Math.sin(j*.12):0)});
   const r=d.push(frame);if(r)results.push(r);
  }};
  feed(1.5,false);assert.equal(results.length,0);assert.equal(d.speaking,false);
  feed(.7,true);feed(.8,false);assert.equal(results.length,1);
 });
}
test("natural conversation stays open through the first minute without a forced wake phrase",()=>{
 let now=1000;const c=createConversationAttention({clock:()=>now});c.opened();now+=45000;
 assert.equal(c.hear("I have been working on the project.").action,"direct");
 assert.equal(c.hear("Hey Mom, can you help me?").action,"ignore");
});
test("single name and greeting bypass paid reasoning while preserving longer requests",()=>{
 const root={};new Function("globalThis",readFileSync("signature.js","utf8"))(root);
 for(const text of ["Alfred","Alfred.","Hey Alfred","Hi, Alfred","Hello Alfred!","Alfred, are you listening?"]){
  assert.equal(root.AlfredSignature.intent(text),"here",text);
 }
 for(const text of ["Alfred, set a timer","Hey Alfred, can you check my calendar","Alfred's notebook"]){
  assert.equal(root.AlfredSignature.intent(text),null,text);
 }
});
test("iPhone uses native sample rate and one complete local decode instead of concurrent speculative decoding",()=>{
 const html=readFileSync("index.html","utf8");
 assert.match(html,/try\{context=new Audio\(\)\}/);
 assert.match(html,/verifiedMode\|\|live\|\|pocketIOS\?null:createTurnPreview/);
 assert.match(html,/captureFrameSize=context.sampleRate>=32000\?1024:CAPTURE_FRAME_SIZE/);
 assert.match(html,/preview\?preview.finish\(frames\):recognizer.recognize\(localAudio\(frames\)\)/);
 assert.doesNotMatch(html,/X-Alfred-STT|createCloudRecognizer|value="cloud"/);
});
test("overlong text on a 1.2-second utterance triggers independent local review",async()=>{
 const source=readFileSync("whisper-trial-worker.js","utf8"),calls=[];
 const {decode}=new Function("self","calls",source+`;moonshine=true;model=async()=>{calls.push("primary");return {text:"We've got a lot of things to do"}};loadCPU=async()=>async()=>{calls.push("review");return {text:"Hey Alfred"}};return {decode};`)({postMessage(){}},calls);
 const audio=new Float32Array(32000);audio.fill(.2,3200,22400);
 assert.equal((await decode(audio)).text,"Hey Alfred");
 assert.deepEqual(calls,["primary","review"]);
});
test("mobile decoder does not silently warm a competing second model",()=>{
 const source=readFileSync("whisper-trial-worker.js","utf8");let timers=0;
 const run=new Function("self","setTimeout","clearTimeout",source+";moonshine=true;scheduleChecker()");
 for(const navigator of [{userAgent:"Mozilla iPhone"},{userAgent:"iPad"},{platform:"MacIntel",maxTouchPoints:5},{deviceMemory:4}]){
  run({navigator},()=>++timers,()=>{});
 }
 assert.equal(timers,0);
 run({navigator:{platform:"Linux"}},()=>++timers,()=>{});
 assert.equal(timers,1);
});
