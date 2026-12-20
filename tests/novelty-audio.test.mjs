import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {SyntheticFamiliarity,NoveltyAcousticDialogue} from "../research/original-audio-model/novelty-runtime.mjs";
import {LATENT,FRAME} from "../research/original-audio-model/codec-runtime.mjs";
const root=new URL("../research/original-audio-model/",import.meta.url);
const read=async name=>JSON.parse(await readFile(new URL(name,root),"utf8"));
const [codec,seq,reference,trace]=await Promise.all(["synthetic-weights.json","dialogue-synthetic-weights.json","novelty-reference.json","novelty-parity.json"].map(read));

test("familiarity checkpoint validates exact quantized nearest-neighbor distance and rejects malformed data",()=>{
 const model=new SyntheticFamiliarity(reference);
 const sample=Uint8Array.from(atob(reference.reference_u8_base64).slice(0,LATENT),c=>c.charCodeAt(0));
 assert.equal(model.score(sample).distance,0);
 assert.equal(model.score(sample).unfamiliar,false);
 assert.equal(model.score(new Uint8Array(LATENT).fill(7)).quiet,true);
 assert.throws(()=>model.score(new Uint8Array(LATENT).fill(15)));
 assert.throws(()=>new SyntheticFamiliarity({...reference,distance_limit:NaN}));
 assert.throws(()=>new SyntheticFamiliarity({...reference,reference_count:100000}));
 assert.throws(()=>new SyntheticFamiliarity({...reference,reference_u8_base64:"bad"}));
});

test("recurrent JS novelty veto and recovery match held-fixed Python verification trace",()=>{
 const model=new NoveltyAcousticDialogue(codec,seq,reference,trace.policy);
 assert.ok(trace.novel.includes(true));assert.ok(trace.veto.includes(true));assert.ok(trace.predictions.some(x=>x!==0));
 for(let i=0;i<trace.user_tokens.length;i++){
  const out=model.step(Uint8Array.from(trace.user_tokens[i]));
  assert.equal(out.novelty.distance,trace.distances[i]);
  assert.equal(out.novelty.unfamiliar,trace.novel[i]);
  assert.equal(out.novelty.veto,trace.veto[i]);
  assert.equal(out.symbol,trace.predictions[i]);
  assert.equal(model.previous,out.symbol);
  assert.equal(out.pcm.length,FRAME);
  if(out.novelty.veto){assert.equal(out.logits,null);assert.ok(model.h.every(v=>v===0));assert.ok(out.pcm.every(v=>v===0))}
 }
 model.reset();assert.equal(model.blocked,false);assert.equal(model.previous,0);
});

test("novelty latch rejects later familiar frames until quiet and never leaks stale hidden state",()=>{
 const model=new NoveltyAcousticDialogue(codec,seq,reference,trace.policy);
 const unknown=Uint8Array.from(trace.user_tokens[trace.novel.indexOf(true)]);
 const familiar=Uint8Array.from(atob(reference.reference_u8_base64).slice(0,LATENT),c=>c.charCodeAt(0));
 assert.equal(model.step(unknown).novelty.veto,true);
 assert.equal(model.step(familiar).novelty.veto,true);
 assert.equal(model.blocked,true);
 assert.throws(()=>model.step(new Uint8Array(1)));
 assert.equal(model.blocked,true);
 assert.equal(model.step(new Uint8Array(LATENT).fill(7)).novelty.veto,true);
 assert.equal(model.blocked,false);
 assert.equal(model.step(familiar).novelty.veto,false);
});
