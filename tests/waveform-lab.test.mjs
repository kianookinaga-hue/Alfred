// Smoke test the generated, self-contained lab in a minimal DOM/Audio API harness.
// This validates actual bundled research code and UI actions, not Safari playback.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import vm from "node:vm";
import {fileURLToPath} from "node:url";
class Element{
 constructor(){this.children=[];this.listeners={};this.textContent="";this.value="";this.disabled=false}
 append(x){this.children.push(x)}
 replaceChildren(){this.children=[]}
 addEventListener(name,fn){this.listeners[name]=fn}
}
test("offline waveform test lab runs eight scenarios through the actual bundled models",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"alfred-lab-")),out=join(dir,"lab.html");
 try{
  execFileSync("python3",[fileURLToPath(new URL("../research/original-audio-model/build-waveform-lab.py",import.meta.url)),out]);
  const html=readFileSync(out,"utf8");assert.ok(html.includes("connect-src 'none'"));assert.ok(!html.includes("/*__BUNDLE__*/"));
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements=Object.fromEntries(["scenario","run","listen","reply","status","timeline","summary"].map(k=>[k,new Element()]));
  elements.scenario.value="clean";let played=0;
  class AudioContext{
   destination={};async resume(){}createBuffer(n,len){const data=new Float32Array(len);return {getChannelData:()=>data}}
   createBufferSource(){return {connect(){},start(){played++},stop(){}}}
   createGain(){return {gain:{value:0},connect(){}}}
  }
  const context={document:{getElementById:id=>elements[id],createElement:()=>new Element()},window:{AudioContext},atob,Uint8Array,Float32Array,Float64Array,DataView,console};
  vm.createContext(context);vm.runInContext(script,context,{timeout:10000});
  for(const s of ["clean","weak","floor","offband","noise","noisy","recovery","quiet"]){
   elements.scenario.value=s;elements.scenario.listeners.change();elements.run.listeners.click();
   assert.match(elements.summary.textContent,/^Response guard: /,s);
   assert.equal(elements.timeline.children.length,5,s);
   assert.equal(elements.timeline.children[0].children[1].children.length,48,s);
   assert.equal(elements.listen.disabled,false,s);
   if(s==="clean")assert.match(elements.summary.textContent,/5\/5 intended reply frames, 0 incorrect emitted frames \(previous: 13\)/);
   if(s==="quiet")assert.match(elements.summary.textContent,/0\/0 intended reply frames, 0 incorrect emitted frames/);
  }
  elements.scenario.value="recovery";elements.run.listeners.click();
  await elements.listen.listeners.click();await elements.reply.listeners.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(played,2);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
