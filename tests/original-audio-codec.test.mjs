import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {OriginalAudioCodec,FRAME,LATENT} from "../research/original-audio-model/codec-runtime.mjs";
const root=new URL("../research/original-audio-model/",import.meta.url);
const weights=JSON.parse(await readFile(new URL("synthetic-weights.json",root),"utf8"));
const fixture=JSON.parse(await readFile(new URL("parity-fixture.json",root),"utf8"));
const codec=new OriginalAudioCodec(weights);
test("original trained audio codec JS inference matches Python synthetic benchmark",()=>{
 for(let i=0;i<fixture.input.length;i++){
  const input=Float32Array.from(fixture.input[i]),encoded=codec.encode(input);
  assert.deepEqual(Array.from(encoded),fixture.tokens[i]);
  const packet=codec.pack(encoded);
  assert.equal(packet.length,8);
  assert.deepEqual(codec.unpack(packet),encoded);
  const decoded=codec.decode(codec.unpack(packet)),expected=fixture.decoded[i];
  assert.equal(decoded.length,FRAME);
  assert.ok(decoded.every((v,j)=>Math.abs(v-expected[j])<2e-5));
 }
});
test("silence reconstructs exactly and reserved codes fail closed",()=>{
 assert.ok(codec.decode(codec.encode(new Float32Array(FRAME))).every(x=>x===0));
 assert.throws(()=>codec.decode(new Uint8Array(LATENT).fill(15)));
 assert.throws(()=>codec.unpack(new Uint8Array(8).fill(255)));
 assert.throws(()=>codec.encode(new Float32Array(FRAME-1)));
 assert.throws(()=>codec.encode(new Float32Array(FRAME).fill(NaN)));
});
test("malformed weights cannot enter inference",()=>{
 const copy=structuredClone(weights);copy.tensors.w1.shape=[1,1];
 assert.throws(()=>new OriginalAudioCodec(copy));
 const other=structuredClone(weights);other.training_data="unknown";
 assert.throws(()=>new OriginalAudioCodec(other));
});

test("original recurrent audio-token model has Python/JS dialogue parity and real PCM output",async()=>{
 const {OriginalAcousticDialogue}=await import("../research/original-audio-model/dialogue-runtime.mjs");
 const seq=JSON.parse(await readFile(new URL("dialogue-synthetic-weights.json",root),"utf8"));
 const trace=JSON.parse(await readFile(new URL("dialogue-parity.json",root),"utf8"));
 const model=new OriginalAcousticDialogue(weights,seq);
 assert.ok(trace.predictions.includes(0));assert.ok(trace.predictions.some(v=>v!==0));
 for(let i=0;i<trace.user_tokens.length;i++){
  const out=model.step(Uint8Array.from(trace.user_tokens[i]));
  assert.equal(out.symbol,trace.predictions[i]);
  assert.ok(out.logits.every((v,j)=>Math.abs(v-trace.logits[i][j])<3e-5));
  assert.equal(out.pcm.length,FRAME);assert.ok(out.pcm.every(Number.isFinite));
  if(out.symbol===0)assert.ok(out.pcm.every(x=>x===0));
 }
 model.reset();
 assert.equal(model.step(Uint8Array.from(trace.user_tokens[0])).symbol,trace.predictions[0]);
 assert.throws(()=>model.step(new Uint8Array(LATENT).fill(15)));
 const output=model.acceptFrame(new Float32Array(FRAME));assert.equal(output.pcm.length,FRAME);
});

test("calibrated research gate abstains only from uncertain synthetic responses",async()=>{
 const {selectiveAudioDecision}=await import("../research/original-audio-model/selective-runtime.mjs");
 const policy={temperature:.8,threshold:.8};
 assert.equal(selectiveAudioDecision([0,1,0,0],policy).withheld,true);
 assert.equal(selectiveAudioDecision([0,1,0,0],policy).symbol,0);
 assert.equal(selectiveAudioDecision([1,0,0,0],policy).withheld,false);
 assert.equal(selectiveAudioDecision([0,30,0,0],policy).symbol,1);
 assert.throws(()=>selectiveAudioDecision([NaN,0,0,0],policy));
 assert.throws(()=>selectiveAudioDecision([0,1,0,0],{temperature:0,threshold:.8}));
 assert.throws(()=>selectiveAudioDecision([0,1,0,0],{temperature:1,threshold:1.1}));
});
test("calibrated closed-loop synthetic audio agrees with Python and yields actual silence",async()=>{
 const {SelectiveAcousticDialogue}=await import("../research/original-audio-model/selective-runtime.mjs");
 const seq=JSON.parse(await readFile(new URL("dialogue-synthetic-weights.json",root),"utf8"));
 const trace=JSON.parse(await readFile(new URL("metacognition-parity.json",root),"utf8"));
 const model=new SelectiveAcousticDialogue(weights,seq,trace.policy);
 assert.ok(trace.withheld.includes(true));
 assert.throws(()=>new SelectiveAcousticDialogue(weights,seq,{temperature:NaN,threshold:1}));
 for(let i=0;i<trace.user_tokens.length;i++){
  const out=model.step(Uint8Array.from(trace.user_tokens[i]));
  assert.equal(out.symbol,trace.predictions[i]);
  assert.equal(out.decision.withheld,trace.withheld[i]);
  assert.ok(Math.abs(out.decision.confidence-trace.confidence[i])<3e-5);
  assert.ok(out.logits.every((v,j)=>Math.abs(v-trace.logits[i][j])<3e-5));
  assert.equal(model.previous,out.symbol);
  if(out.decision.withheld)assert.ok(out.pcm.every(x=>x===0));
 }
 model.reset();assert.equal(model.lastDecision,null);assert.equal(model.previous,0);
});
