import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import "../pocket-voice-core.js";
import "../speech-queue.js";
import "../spoken-text.js";
const P=globalThis.AlfredPocketVoice;
function context() {
  const nodes=[];
  return {currentTime:0,nodes,state:"running",destination:{},resume:async()=>{},
    createBuffer(_c,n,rate){return{duration:n/rate,getChannelData:()=>new Float32Array(n)};},
    createBufferSource(){const n={connect(){},disconnect(){},start(t){this.when=t;},stop(){this.stopped=true;}};nodes.push(n);return n;}};
}
const chunk=()=>new Float32Array(5760).fill(.1);
function trace(arrivals,adaptive=false,Player=P.StreamPlayer){
  const c=context(),p=new Player(c,{adaptive});
  for(const t of arrivals){c.currentTime=t;p.push(chunk());}
  p.flush();
  const gaps=c.nodes.slice(1).map((n,i)=>Math.max(0,n.when-c.nodes[i].when-c.nodes[i].buffer.duration));
  const out={onsetMs:Math.round(c.nodes[0].when*1000),gaps:p.underruns,extraSilenceMs:Math.round(gaps.reduce((a,b)=>a+b,0)*1000),samples:c.nodes.reduce((n,b)=>n+b.buffer.duration*24000,0)};
  p.cancel();return out;
}
test("warm fast producer starts earlier without dropping samples or introducing an underrun",()=>{
 const timestamps=[.20,.32,.44,.56,.68,.80,.92,1.04,1.16,1.28];
 const baseline=trace(timestamps),adaptive=trace(timestamps,true);
 assert.equal(baseline.onsetMs,790);assert.equal(adaptive.onsetMs,620);
 assert.equal(adaptive.gaps,0);assert.equal(baseline.gaps,0);assert.equal(adaptive.samples,baseline.samples);
 console.log("fast synthetic trace",JSON.stringify({baseline,adaptive}));
});
test("uneven startup retains conservative buffering and no new underruns",()=>{
 const timestamps=[.25,.75,1.17,1.58,1.74,1.87,2.08,2.29,2.42,2.65,2.86,3.03];
 const baseline=trace(timestamps),adaptive=trace(timestamps,true);
 assert.deepEqual(adaptive,baseline);assert.equal(adaptive.gaps,0);
 console.log("uneven synthetic trace",JSON.stringify({baseline,adaptive}));
});
test("a producer slower than playback honestly reports underruns rather than discarding samples",()=>{
 const timestamps=Array.from({length:15},(_,i)=>.25+i*.55);
 const baseline=trace(timestamps),adaptive=trace(timestamps,true);
 assert.ok(adaptive.gaps>0);assert.deepEqual(adaptive,baseline);
 console.log("slow synthetic trace",JSON.stringify({baseline,adaptive}));
});
test("speech input waits, preserves order and seals without starvation",async()=>{
 const input=new P.SpeechInput(),first=input.next();
 assert.ok(input.push("Good evening, sir."));assert.equal(await first,"Good evening, sir.");
 input.push("Everything is ready.");input.seal();
 assert.equal(await input.next(),"Everything is ready.");assert.equal(await input.next(),null);
 assert.equal(input.text,"Good evening, sir. Everything is ready.");assert.equal(input.push("Late"),false);
});
test("cancel immediately resolves a waiting consumer and drops buffered text",async()=>{
 const input=new P.SpeechInput(),wait=input.next();input.cancel();assert.equal(await wait,null);
 const queued=new P.SpeechInput();queued.push("Stale");queued.cancel();assert.equal(await queued.next(),null);
});
async function liveFunction(){
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const c=context(),calls=[],players=[];
 const fakeEngine={async generate(text,onChunk){calls.push({text,at:c.currentTime,scheduled:c.nodes.length});for(let i=0;i<4;i++){c.currentTime+=.12;onChunk(chunk());}return{ok:true,audioSeconds:.96,generatedMs:480};}};
 class TestPlayer extends P.StreamPlayer{constructor(...args){super(...args);players.push(this)}async drain(){this.flush();this.drained=true;return true;}}
 const scope={AlfredSpokenText:globalThis.AlfredSpokenText,AlfredPocketVoice:{...P,StreamPlayer:TestPlayer,approved:()=>null},cloneContext:c,cloneEpoch:1,pocketEngine:fakeEngine,pocketPlayer:null,pocketUtterances:[],pocketInputs:new Set(),speechQueue:Promise.resolve(),speaking:false,voiceStatus:{},performance:{now:()=>c.currentTime*1000},unlockCloneAudio:()=>{},warmOriginalVoice:async()=>({label:"Original"}),holding:false,localStorage:{getItem:()=>null}};
 vm.createContext(scope);vm.runInContext(html.slice(html.indexOf("function speakOriginal("),html.indexOf("let greetingStarted=")),scope);
 return {c,calls,players,scope,html};
}
test("actual app speech function generates the next segment before the first finishes and keeps a single player",async()=>{
 const {c,calls,players,scope}=await liveFunction(),input=new P.SpeechInput();
 input.push("Good evening, sir.");
 const done=scope.speakOriginal("Good evening, sir.",1,null,()=>{},input);
 // The next finalized text is available before first playback finishes.
 input.push("The system is ready.");input.seal();
 assert.equal(await done,true);
 assert.equal(players.length,1);assert.equal(calls.length,2);
 assert.deepEqual(calls.map(x=>x.text),["Good evening, sir.","The system is ready."]);
 assert.ok(calls[1].at<c.nodes[0].when+.96);
 assert.equal(players[0].underruns,0);
 for(let i=1;i<c.nodes.length;i++)assert.ok(Math.abs(c.nodes[i].when-c.nodes[i-1].when-.24)<1e-8);
 assert.equal(c.nodes.length,8);
 assert.equal(scope.pocketInputs.size,0);
 console.log("continuous turn",JSON.stringify({segments:calls.length,players:players.length,interSegmentSilenceMs:0}));
});
test("actual app function stops when a waiting input is cancelled",async()=>{
 const {calls,scope,players}=await liveFunction(),input=new P.SpeechInput();input.push("First sentence.");
 const done=scope.speakOriginal("First sentence.",1,null,()=>{},input);
 // Wait for the fake generation and the subsequent input wait.
 for(let i=0;i<10&&!input.waiter;i++)await Promise.resolve();
 input.cancel();
 assert.equal(await done,false);assert.equal(calls.length,1);assert.equal(players[0].cancelled,true);
 assert.equal(input.push("Stale"),false);
});
test("actual local speech path removes written citations and markup before generating; no extra voice request",async()=>{
 const {calls,scope}=await liveFunction();
 const original="**Right.** Your appointment is at 3:30 PM [1].\nSources: Calendar";
 assert.equal(await scope.speakOriginal(original,1),true);
 assert.deepEqual(calls.map(c=>c.text),["Right. Your appointment is at 3:30 PM."]);
 assert.match(original,/Sources: Calendar/);
});
test("a tiny partial segment is not prematurely flushed before the rest of the sentence arrives",async()=>{
 const {c,scope,players}=await liveFunction(),input=new P.SpeechInput();
 let generated=0;
 scope.pocketEngine.generate=async(_text,onChunk)=>{generated++;c.currentTime+=.12;onChunk(chunk());return{ok:true,audioSeconds:.24,generatedMs:120};};
 input.push("First.");
 const done=scope.speakOriginal("First.",1,null,()=>{},input);
 for(let i=0;i<20&&!input.waiter;i++)await Promise.resolve();
 assert.equal(generated,1);assert.equal(c.nodes.length,0);assert.equal(players[0].pendingSamples,5760);
 input.push("The rest.");input.seal();assert.equal(await done,true);
 assert.equal(generated,2);assert.equal(c.nodes.length,2);assert.equal(players[0].underruns,0);
});

test("two fast intervals prevent a false-fast startup on a burst followed by a decoder stall",async()=>{
 const source=await readFile(new URL("../pocket-voice-core.js",import.meta.url),"utf8");
 const old=vm.createContext({globalThis:null,Float32Array,setTimeout,clearTimeout});old.globalThis=old;
 vm.runInContext(source.replaceAll("this.fastIntervals>=2","this.fastIntervals>=1"),old);
 const burst=[.10,.20,.95,1.05,1.15,1.25,1.35,1.45,1.55,1.65];
 const baseline=trace(burst,true,old.AlfredPocketVoice.StreamPlayer),guarded=trace(burst,true);
 assert.equal(baseline.gaps,1);assert.equal(guarded.gaps,0);assert.equal(guarded.samples,baseline.samples);
 assert.ok(guarded.onsetMs>baseline.onsetMs);
 console.log("burst-stall trace",JSON.stringify({baseline,guarded}));
});
