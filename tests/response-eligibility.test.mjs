import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {ResponseGuardedDialogue} from "../research/original-audio-model/response-eligibility-runtime.mjs";
import {FRAME,SAMPLE_RATE} from "../research/original-audio-model/codec-runtime.mjs";
const root=new URL("../research/original-audio-model/",import.meta.url);
const read=async name=>JSON.parse(await readFile(new URL(name,root),"utf8"));
const [codec,seq,cfg,trace,expected]=await Promise.all(["synthetic-weights.json","dialogue-synthetic-weights.json","waveform-config.json","waveform-parity.json","response-eligibility-parity.json"].map(read));
const quiet=new Float32Array(FRAME);
const tone=(f)=>Float32Array.from({length:FRAME},(_,j)=>.46*Math.sin(2*Math.PI*f*j/SAMPLE_RATE));
const bytes=Uint8Array.from(atob(trace.pcm_f32le),v=>v.charCodeAt(0)),view=new DataView(bytes.buffer);
function frame(i){const k=trace.nonzero_indices.indexOf(i);return k===-1?quiet:Float32Array.from({length:FRAME},(_,j)=>view.getFloat32(4*(k*FRAME+j),true))}
test("response guards never emit on 512 idle frames without fresh accepted input",()=>{
 for(const resetIdle of [true,false]){
  const model=new ResponseGuardedDialogue(codec,seq,cfg,{resetIdle});
  for(let t=0;t<512;t++){const out=model.acceptFrame(quiet);assert.equal(out.symbol,0);assert.equal(model.previous,0);assert.equal(out.response.permitted,false);assert.ok(out.pcm.every(v=>v===0))}
 }
});
test("both response eligibility variants match Python recurrent parity, including actual output feedback",()=>{
 for(const [name,resetIdle] of [["reset_idle",true],["context",false]]){
  const model=new ResponseGuardedDialogue(codec,seq,cfg,{resetIdle}),data=expected[name];
  for(let t=0;t<data.predictions.length;t++){
   const o=model.acceptFrame(frame(t));
   assert.equal(o.symbol,data.predictions[t]);assert.equal(o.response.permitted,data.permit[t]);assert.equal(o.waveform.veto,data.veto[t]);assert.equal(model.previous,o.symbol);
   if(!o.response.permitted)assert.ok(o.pcm.every(v=>v===0));
  }
 }
});
test("permit opens only on fourth quiet frame, closes after eighth, resets on unfamiliar input",()=>{
 const m=new ResponseGuardedDialogue(codec,seq,cfg);
 assert.equal(m.acceptFrame(tone(130)).response.permitted,false);
 for(let i=1;i<=12;i++)assert.equal(m.acceptFrame(quiet).response.permitted,i>=4&&i<=8);
 m.acceptFrame(tone(130));assert.equal(m.acceptFrame(tone(195)).waveform.veto,true);
 assert.equal(m.acceptFrame(tone(130)).waveform.veto,true);
 assert.equal(m.acceptFrame(quiet).waveform.veto,true);
 for(let i=0;i<15;i++)assert.equal(m.acceptFrame(quiet).symbol,0);
 assert.throws(()=>m.acceptFrame(new Float32Array(1)));
});
