import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {to16k,wordError,hasSpeech} from "../whisper-local.js";
test("48k PCM resamples to 16k with averaging",()=>{const a=to16k(new Float32Array([1,0,-1,0.3,0.3,0.3]),48000);assert.equal(a.length,2);assert.equal(a[0],0);assert.ok(Math.abs(a[1]-0.3)<1e-6);});
test("empty and unsupported audio handling",()=>{assert.equal(to16k(new Float32Array(),44100).length,0);assert.throws(()=>to16k(new Float32Array(1),8000));assert.equal(hasSpeech(new Float32Array(160)),false);assert.equal(hasSpeech(new Float32Array(160).fill(0.04)),true);});
test("word error counts substitutions, omissions and insertions",()=>{assert.equal(wordError("Alfred, read it.","alfred read it"),0);assert.equal(wordError("Alfred read it","outside read it"),1/3);assert.equal(wordError("a b","a"),0.5);assert.equal(wordError("a","a b"),1);assert.equal(wordError("","a"),null);});
test("trial uses a local worker and no command submission",()=>{const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");const ui=read("whisper-trial.js"),worker=read("whisper-trial-worker.js");assert.match(ui,/audio.buffer/);assert.doesNotMatch(ui,/fetch\(|\/api\//);assert.match(worker,/automatic-speech-recognition/);assert.match(worker,/device:"wasm"/);assert.doesNotMatch(worker,/ElevenLabs|\/api\//);});

import {createLocalRecognizer} from "../auditory-recognizer.mjs";
test("explicit recognizer close does not restart transcription",async()=>{
 let workers=0, started;
 const recognitionStarted=new Promise(resolve=>{started=resolve;});
 const recognizer=createLocalRecognizer({makeWorker:()=>{
  workers++;
  return {terminate(){},postMessage({type}){
   if(type==="load")queueMicrotask(()=>this.onmessage({data:{type:"ready"}}));
   else started();
  }};
 }});
 const result=recognizer.recognize(new Float32Array(160));
 const rejected=assert.rejects(result,/Local recognizer closed/);
 await recognitionStarted;
 recognizer.close();
 await rejected;
 assert.equal(workers,1);
});
test('phone input rejects strong out-of-band interference while retaining speech frequencies',()=>{
 for(const rate of [44100,48000]){
  const tone=(i,f,r)=>Math.sin(2*Math.PI*f*i/r)
  const signal=Float32Array.from({length:rate},(_,i)=>.1*tone(i,1000,rate)+.1*tone(i,11800,rate))
  const out=to16k(signal,rate)
  const amplitude=f=>2*out.reduce((a,x,i)=>a+x*tone(i,f,16000),0)/out.length
  assert.ok(amplitude(1000)>.09)
  assert.ok(Math.abs(amplitude(4200))<.005)
 }
})
