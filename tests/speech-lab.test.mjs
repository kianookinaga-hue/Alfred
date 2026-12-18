import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {HEARING_MODEL as m} from "../hearing-model-v1.js";
import {keywordFeatures,encodeKeyword,classifyHead,pcm16,decodePCM,validateExample,fitPersonalHead,datasetManifest} from "../speech-lab-core.js";
const reference=JSON.parse(readFileSync(new URL("./hearing-parity-fixture.json",import.meta.url),"utf8"));
const wave=(phase=0,scale=1)=>Float32Array.from({length:16000},(_,i)=>i<800||i>=13600?0:scale*(.05*Math.sin(i*.09+phase)+.025*Math.sin(i*.21))*(.6+.4*Math.sin(i*.001)**2));
test("browser acoustic features and probabilities match real Python checkpoint",()=>{
 const f=keywordFeatures(wave());
 assert.equal(f.length,m.input);
 const maxErr=Math.max(...f.map((v,i)=>Math.abs(v-reference.features[i])));
 assert.ok(maxErr<.0003,"feature error "+maxErr);
 const p=classifyHead(m,encodeKeyword(m,f)).probs;
 assert.ok(Math.max(...p.map((v,i)=>Math.abs(v-reference.probabilities[i])))<.001);
});
function sample(id,label="alfred",split="train",phase=0){
 return {id,mode:"keyword",split,text:label,label,heard:"uncertain",createdAt:"2026-12-18T00:00:00Z",pcm:pcm16(wave(phase))};
}
test("approved sample schema rejects blank transcript, mismatched label or oversized PCM",()=>{
 const e=sample("x");
 assert.equal(validateExample(e).label,"alfred");
 assert.throws(()=>validateExample({...e,text:""}),/spoken words/);
 assert.throws(()=>validateExample({...e,text:"stop"}),/match/);
 assert.throws(()=>validateExample({...e,pcm:new Int16Array(300000)}),/audio/);
 assert.throws(()=>validateExample({...e,split:"both"}),/Invalid example/);
 assert.throws(()=>pcm16(new Float32Array(100).fill(0)),/length/);
});
test("export includes audio with explicit labels and no provider credential",()=>{
 const original=sample("x"),out=datasetManifest([original]);
 assert.equal(out.format,"alfred-speech-dataset-v1");
 assert.equal(out.examples[0].split,"train");
 assert.equal(out.sampleRate,16000);
 const raw=Buffer.from(out.examples[0].pcm,"base64");
 assert.equal(raw.length,original.pcm.length*2);
 assert.equal(raw.readInt16LE(1800),original.pcm[900]);
 assert.ok(!JSON.stringify(out).includes("apiKey"));
 assert.equal(decodePCM(new Int16Array([-32768,32767]))[0],-1);
});
test("training refuses insufficient samples and keeps independent validation out of gradients",()=>{
 assert.throws(()=>fitPersonalHead(m,[sample("only")]),/at least 12/);
 assert.throws(()=>fitPersonalHead(m,[sample("same"),sample("same","alfred","validation")]),/unique/);
 const rows=[];
 for(let j=0;j<3;j++){
  const l=["alfred","stop","wait"][j];
  for(let k=0;k<4;k++)rows.push(sample("t"+j+k,l,"train",j*.9+k*.2));
  for(let k=0;k<2;k++)rows.push(sample("v"+j+k,l,"validation",j*.9+k*.2+.12));
 }
 const w=m.w2.slice(),r=fitPersonalHead(m,rows);
 assert.equal(r.trainCount,12);assert.equal(r.before.count,6);assert.equal(r.after.count,6);assert.deepEqual(m.w2,w);
 // Changing validation labels must not affect learned tensors.
 const changed=rows.map(e=>e.split==="validation"?{...e,label:({"alfred":"stop","stop":"wait","wait":"alfred"})[e.label],text:({"alfred":"stop","stop":"wait","wait":"alfred"})[e.label]}:e);
 const q=fitPersonalHead(m,changed);
 assert.deepEqual(r.head,q.head);
 assert.equal(typeof r.accepted,"boolean");
 assert.ok(r.accepted=== (r.after.correct>=r.before.correct&&r.after.loss<r.before.loss-.01));
});
test("lab has no API/HTTP writes, and storage is explicit after user review",()=>{
 const js=readFileSync(new URL("../speech-lab.js",import.meta.url),"utf8"),vault=readFileSync(new URL("../speech-lab-vault.js",import.meta.url),"utf8"),worker=readFileSync(new URL("../speech-lab-trainer.js",import.meta.url),"utf8");
 assert.doesNotMatch(js+vault+worker,/fetch\(|\/api\/|XMLHttpRequest|sendBeacon/);
 assert.match(js,/el\("save"\)\.onclick=save/);
 assert.match(js,/onmessage=e=>capture/);
 assert.match(js,/visibilitychange/);
 assert.match(vault,/indexedDB\.open/);
 assert.match(js,/candidate\?\.accepted/);
});
