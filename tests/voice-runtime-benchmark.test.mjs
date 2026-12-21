import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import "../pocket-voice-core.js";
import {createLocalRecognizer} from "../auditory-recognizer.mjs";
import {createDuplexEngine} from "../duplex-engine.mjs";
import {to16k} from "../whisper-local.js";
import {benchmarkVoiceLoop} from "../research/original-audio-model/voice-runtime-benchmark.mjs";

const {PocketEngine,StreamPlayer}=globalThis.AlfredPocketVoice;
const utterance=Float32Array.from({length:16000},(_,i)=>.09*Math.sin(i*.075));
const pcm=Float32Array.from({length:12000},(_,i)=>.09*Math.sin(i*.05));
const ref={digest:"a".repeat(64),pcm:Float32Array.from({length:24000},(_,i)=>.09*Math.sin(i*.05))};

function fakeAudio(){
 const scheduled=[],nodes=[];let c={currentTime:0,destination:{},
 createBuffer(_,n,rate){const data=new Float32Array(n);return {duration:n/rate,getChannelData:()=>data,data}},
 createBufferSource(){const node={connect(){},disconnect(){},start(at){scheduled.push({at,end:at+this.buffer.duration});nodes.push(this)},stop(){this.onended?.()}};return node}};
 return {c,scheduled,finish(){for(const node of nodes.splice(0))node.onended?.();}};
}
function fakeVoice(clock,{slow=false,silent=false}={}){
 return new PocketEngine({clock:()=>clock.now,makeWorker:()=>{
  const worker={terminate(){},postMessage(m){queueMicrotask(()=>{
   const send=data=>worker.onmessage({data});
   if(m.type==="load")send({type:"loaded"});
   if(m.type==="encode_voice")send({type:"voice_encoded",cached:false});
   if(m.type==="generate"){
    assert.equal(m.data.voice,"custom");
    for(let i=0;i<2;i++){clock.now+=slow?1000:100;send({type:"audio_chunk",data:silent?new Float32Array(pcm.length):pcm});}
    send({type:"stream_ended"});
   }
  })}};return worker;
 }});
}
function hearing(clock,results){
 return createLocalRecognizer({makeWorker:()=>{
  const worker={terminate(){},postMessage(m){queueMicrotask(()=>{
   if(m.type==="load")worker.onmessage({data:{type:"ready"}});
   else{assert.ok(m.audio instanceof Float32Array);clock.now+=100;worker.onmessage({data:{type:"result",text:results.shift()??""}});}
  })}};return worker;
 }});
}
function trial({slow=false,silent=false,expected="Hello Alfred",actual=expected}={}){
 const clock={now:0},audio=fakeAudio(),voice=fakeVoice(clock,{slow,silent}),recognizer=hearing(clock,[actual,"Good morning"]);
 const factory=()=>{const player=new StreamPlayer(audio.c,{lead:.12,prebuffer:.48});const drain=player.drain.bind(player);
  player.drain=()=>{const promise=drain();queueMicrotask(()=>audio.finish());return promise};return player;};
 const result=benchmarkVoiceLoop({recognizer,voice,reference:ref,playerFactory:factory,fixtures:[{label:"Annotated test",expected,pcm:utterance}],phrase:"Good morning",clock:()=>clock.now});
 return {result,audio,recognizer,voice};
}
test("actual recognizer and original voice controllers route PCM through an instrumented loop",async()=>{
 const {result,audio,recognizer,voice}=trial();try{
  const report=await result;assert.equal(report.pass,true);assert.equal(report.tests[0].wer,0);assert.equal(report.tests[0].rtf,.1);
  assert.equal(report.speech.loopbackWer,0);assert.equal(report.speech.gaps,0);assert.equal(report.speech.rtf,.2);
  assert.equal(audio.scheduled.length,2);assert.equal(audio.scheduled[1].at,audio.scheduled[0].end);
 }finally{recognizer.close();voice.break(Error("done"))}
});
test("slower-than-real-time generation cannot pass",async()=>{
 const {result,recognizer,voice}=trial({slow:true});try{assert.equal((await result).pass,false)}finally{recognizer.close();voice.break(Error("done"))}
});
test("incorrect transcription cannot pass",async()=>{
 const {result,recognizer,voice}=trial({actual:"Unrelated"});try{assert.equal((await result).pass,false)}finally{recognizer.close();voice.break(Error("done"))}
});
test("silent speech output fails even when the transcription endpoint claims success",async()=>{
 const {result,recognizer,voice}=trial({silent:true});try{await assert.rejects(result,/silent/)}finally{recognizer.close();voice.break(Error("done"))}
});
test("microphone detector submits PCM after silence and resampling preserves duration",()=>{
 const ctx=vm.createContext({Float32Array,Math});
 vm.runInContext(readFileSync(new URL("../voice-capture.js",import.meta.url),"utf8"),ctx);
 const detector=ctx.createUtteranceDetector(48000);
 let segmented=null,acceptedAt=0;
 const sample=new Float32Array(48000*2);
 for(let i=0;i<48000;i++)sample[i]=.09*Math.sin(i*.025);
 for(let i=0;i+1024<=sample.length;i+=1024){const frames=detector.push(sample.slice(i,i+1024));if(frames){segmented=frames;acceptedAt=(i+1024)/48000;}}
 assert.ok(segmented);assert.ok(acceptedAt>=1.3&&acceptedAt<1.7);
 const size=segmented.reduce((sum,f)=>sum+f.length,0),merged=new Float32Array(size);let offset=0;
 for(const f of segmented){merged.set(f,offset);offset+=f.length;}
 assert.equal(to16k(merged,48000).length,Math.floor(size/3));
});
test("actual duplex discards no-speech results and does not interrupt",async()=>{
 let responded=0,interrupted=0,blank=0;
 const duplex=createDuplexEngine({verify:()=>true,recognize:async()=>"[BLANK_AUDIO]",respond:()=>responded++,interrupt:()=>interrupted++,onNoSpeech:()=>blank++});
 duplex.start();assert.equal(await duplex.submit(utterance),false);assert.deepEqual([responded,interrupted,blank],[0,0,1]);duplex.stop();
});
test("adaptive playback admits a scheduling gap rather than concealing it",async()=>{
 const a=fakeAudio(),p=new StreamPlayer(a.c,{lead:.12,prebuffer:.48,adaptive:true});
 p.push(pcm);assert.equal(p.first,true);
 a.c.currentTime=1.2;p.push(pcm);
 assert.equal(p.underruns,1);assert.ok(a.scheduled[1].at>a.scheduled[0].end);
 const ending=p.drain();a.finish();assert.equal(await ending,true);
});
