import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {WaveformFamiliarity,WaveformAcousticDialogue} from "../research/original-audio-model/waveform-runtime.mjs";
import {FRAME,SAMPLE_RATE} from "../research/original-audio-model/codec-runtime.mjs";
const root=new URL("../research/original-audio-model/",import.meta.url);
const read=async name=>JSON.parse(await readFile(new URL(name,root),"utf8"));
const [codec,seq,config,trace]=await Promise.all(["synthetic-weights.json","dialogue-synthetic-weights.json","waveform-config.json","waveform-parity.json"].map(read));
function tone(f,a=.5){return Float32Array.from({length:FRAME},(_,i)=>a*Math.sin(2*Math.PI*f*i/SAMPLE_RATE))}
const bytes=Uint8Array.from(atob(trace.pcm_f32le),v=>v.charCodeAt(0)),view=new DataView(bytes.buffer);
function frame(i){const k=trace.nonzero_indices.indexOf(i);return k===-1?new Float32Array(FRAME):Float32Array.from({length:FRAME},(_,j)=>view.getFloat32(4*(k*FRAME+j),true))}
test("waveform residual catches overlapping synthetic tones before compression",()=>{
 const gate=new WaveformFamiliarity(config),clean=tone(130),interference=tone(300,.05);
 const mixed=Float32Array.from(clean,(v,i)=>v+interference[i]);
 assert.equal(gate.score(clean).unfamiliar,false);
 assert.equal(gate.score(mixed).unfamiliar,true);
 assert.equal(gate.score(new Float32Array(FRAME)).quiet,true);
 assert.throws(()=>gate.score(new Float32Array(FRAME).fill(NaN)));
 assert.throws(()=>new WaveformFamiliarity({...config,residual_limit:NaN}));
});
test("pre-codec scores, episode veto and neural outputs match Python verification trace",()=>{
 const model=new WaveformAcousticDialogue(codec,seq,config);
 for(let i=0;i<trace.predictions.length;i++){
  const o=model.acceptFrame(frame(i));
  assert.ok(Math.abs(o.waveform.residual-trace.scores[i])<1e-9);
  assert.equal(o.waveform.quiet,trace.quiet[i]);assert.equal(o.waveform.unfamiliar,trace.novel[i]);
  assert.equal(o.waveform.veto,trace.veto[i]);assert.equal(o.symbol,trace.predictions[i]);
  assert.equal(model.previous,o.symbol);
  if(o.waveform.veto)assert.ok(o.pcm.every(v=>v===0));
 }
 model.reset();assert.equal(model.blocked,false);assert.equal(model.previous,0);
});
test("a rejected event cannot carry over into the next known input before a real quiet boundary",()=>{
 const model=new WaveformAcousticDialogue(codec,seq,config);
 assert.equal(model.acceptFrame(tone(195)).waveform.veto,true);
 assert.equal(model.acceptFrame(tone(130)).waveform.veto,true);
 assert.throws(()=>model.acceptFrame(new Float32Array(2)));
 assert.equal(model.blocked,true);
 assert.equal(model.acceptFrame(new Float32Array(FRAME)).waveform.veto,true);
 assert.equal(model.blocked,false);
 assert.equal(model.acceptFrame(tone(130)).waveform.veto,false);
});
