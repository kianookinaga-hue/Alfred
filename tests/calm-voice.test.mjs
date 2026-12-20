import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {deliveryInstruction} from "../delivery-style.js";
import {spokenAnswer} from "../spoken-answer.js";
const source=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
const scope=vm.createContext({self:{location:{origin:"https://alfred.test"},postMessage(){}},console:{log(){}}});
vm.runInContext(source,scope);
const random=()=>{let state=20261219;let calls=0;const fn=()=>{calls++;state=(Math.imul(1664525,state)+1013904223)>>>0;return (state+.5)/4294967296;};fn.count=()=>calls;return fn;};
const meanSquare=x=>x.reduce((sum,v)=>sum+v*v,0)/x.length;
test("actual custom-voice sampler has moderately lower latent variance with the same work and original algorithm",()=>{
 const a=new Float32Array(8192),b=new Float32Array(8192),r1=random(),r2=random();
 scope.sampleVoiceLatent(a,"custom",r1);
 scope.sampleVoiceLatent(b,"other",r2);
 assert.equal(r1.count(),r2.count());assert.equal(r1.count(),16384);
 assert.ok(a.every(Number.isFinite)&&b.every(Number.isFinite));
 // The legacy sampler is unchanged for any non-custom voice.
 const legacy=new Float32Array(b.length),r3=random();
 for(let i=0;i<legacy.length;i++)legacy[i]=Math.sqrt(-2*Math.log(r3()))*Math.cos(2*Math.PI*r3())*Math.sqrt(.7);
 assert.deepEqual(b,legacy);
 const ratio=meanSquare(a)/meanSquare(b);
 assert.ok(Math.abs(ratio-(.5/.7))<1e-6);
 console.log("seeded synthetic latent variance",JSON.stringify({baseline:meanSquare(b),calmer:meanSquare(a),ratio,randomCalls:r1.count()}));
 assert.match(source,/sampleVoiceLatent\(latent, voiceName\);/);
 assert.match(source,/const LSD_STEPS = 1;/);
});
test("spoken text removes theatrical cues and excessive punctuation, while preserving questions and meaningful facts",()=>{
 const cases=[
  ["[laughs] Well done!!!","Well done."],
  ["(sighs) Let's try again!!","Let's try again."],
  ["What happened?!?","What happened?"],
  ["Well[chuckles] done.","Well done."],
  ["Are you all right?","Are you all right?"],
  ["That's £12.50, at 3:30 PM.","That's £12.50, at 3:30 PM."],
  ["Use `x!=y` or `!!x`.","Use `x!=y` or `!!x`."],
  ["The note reads: I heard laughter.","The note reads: I heard laughter."]
 ];
 for(const [raw,expected] of cases){assert.equal(spokenAnswer(raw),expected);assert.equal(spokenAnswer(expected),expected);}
});
test("spoken style stays warm but restrained without discarding details or honest uncertainty",()=>{
 const prompt=deliveryInstruction({spoken:true,detailed:true});
 for(const phrase of ["composed, steady and warm","not dramatic pitch cues","theatrical pauses","Let real questions sound like questions","do not truncate","confirmed tool receipts"])assert.ok(prompt.includes(phrase),phrase);
 assert.doesNotMatch(deliveryInstruction({spoken:false}),/theatrical pauses/);
});
test("both original voice runtimes load the revised inference code without resetting cached model weights",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/makeWorker:\(\)=>new Worker\("\.\/inference-worker\.js\?v=58"\)/);
 assert.match(html,/new MainThreadWorkerShim\("\.\/inference-worker\.js\?v=58"\)/);
 assert.match(html,/spoken-text\.js\?v=2/);
 assert.match(source,/const MODEL_CACHE_VERSION = "alfred-models-english-v49";/);
 assert.match(source,/const VOICE_CONDITIONING_DB = "alfred-voice-conditioning-v1";/);
});
