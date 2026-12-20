// Smoke test the generated, self-contained lab in a minimal DOM/native audio harness.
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
 pause(){} load(){} removeAttribute(name){delete this[name]}
}
test("offline waveform test lab runs ten scenarios through the actual bundled models",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"alfred-lab-")),out=join(dir,"lab.html");
 try{
  execFileSync("python3",[fileURLToPath(new URL("../research/original-audio-model/build-waveform-lab.py",import.meta.url)),out]);
  const html=readFileSync(out,"utf8");assert.ok(html.includes("connect-src 'none'"));assert.ok(!html.includes("/*__BUNDLE__*/"));
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements=Object.fromEntries(["scenario","run","listen","reply","status","timeline","summary","player","speaker","audition","audio-status"].map(k=>[k,new Element()]));
  elements.scenario.value="clean";elements.audition.value="speaker";let played=0;
  let captured=[];
  elements.player.play=function(){played++;captured.push(this.src);this.listeners.playing();return Promise.resolve()};
  const context={document:{getElementById:id=>elements[id],createElement:()=>new Element()},window:{},atob,btoa,Uint8Array,Float32Array,Float64Array,DataView,console};
  vm.createContext(context);vm.runInContext(script,context,{timeout:10000});
  for(const s of ["clean","weak","floor","offband","noise","noisy","recovery","quiet","colored","floorNoisy"]){
   elements.scenario.value=s;elements.scenario.listeners.change();elements.run.listeners.click();
   assert.match(elements.summary.textContent,/^Response guard: /,s);
   assert.equal(elements.timeline.children.length,6,s);
   assert.equal(elements.timeline.children[0].children[1].children.length,48,s);
   assert.equal(elements.listen.disabled,false,s);
   if(s==="clean")assert.match(elements.summary.textContent,/5\/5 intended reply frames, 0 incorrect emitted frames \(previous: 13\)/);
   if(s==="noisy")assert.match(elements.summary.textContent,/Noise-aware: 5\/5 intended reply frames, 0 incorrect emitted frames/);
   if(s==="colored")assert.match(elements.summary.textContent,/Noise-aware: 0\/5 intended reply frames/);
   if(s==="floorNoisy")assert.match(elements.summary.textContent,/Noise-aware: 0\/0 intended reply frames, [1-9]/);
   if(s==="quiet")assert.match(elements.summary.textContent,/0\/0 intended reply frames, 0 incorrect emitted frames/);
  }
  // Native audio playback gets valid 16-bit mono PCM WAV bytes, not just a callback.
  function checkWav(uri,rate,silent){
   assert.match(uri,/^data:audio\/wav;base64,/);
   const wav=Buffer.from(uri.split(",")[1],"base64");
   assert.equal(wav.toString("ascii",0,4),"RIFF");assert.equal(wav.toString("ascii",8,12),"WAVE");
   assert.equal(wav.readUInt32LE(24),rate);assert.equal(wav.readUInt16LE(34),16);
   assert.equal(wav.readUInt32LE(40),wav.length-44);
   let peak=0;for(let i=44;i<wav.length;i+=2)peak=Math.max(peak,Math.abs(wav.readInt16LE(i)));
   if(silent)assert.equal(peak,0);else assert.ok(peak>100&&peak<32767);
   return wav;
  }
  elements.scenario.value="clean";elements.run.listeners.click();
  elements.listen.listeners.click();elements.reply.listeners.click();elements.speaker.listeners.click();
  checkWav(captured[0],48000,false);checkWav(captured[1],48000,false);checkWav(captured[2],48000,false);
  assert.match(elements["audio-status"].textContent,/Playing independent speaker test/);
  elements.audition.value="original";elements.audition.listeners.change();elements.reply.listeners.click();
  assert.equal(checkWav(captured[3],24000,false).length,44+48*480*2);
  elements.scenario.value="quiet";elements.run.listeners.click();elements.reply.listeners.click();
  checkWav(captured[4],24000,true);assert.match(elements["audio-status"].textContent,/exact silence/);
  elements.audition.value="speaker";elements.audition.listeners.change();elements.reply.listeners.click();checkWav(captured[5],48000,true);
  assert.equal(played,6);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test("noise-aware browser scores and decisions match Python fixture",async()=>{
 const {NoiseAwareFamiliarity}=await import("../research/original-audio-model/noise-aware-runtime.mjs");
 const {FRAME}=await import("../research/original-audio-model/codec-runtime.mjs");
 const results=JSON.parse(readFileSync(new URL("../research/original-audio-model/noise-aware-results.json",import.meta.url),"utf8"));
 const fixture=JSON.parse(readFileSync(new URL("../research/original-audio-model/noise-aware-parity.json",import.meta.url),"utf8"));
 const detector=new NoiseAwareFamiliarity(results.calibration),raw=Buffer.from(fixture.pcm_f32le,"base64");
 for(let i=0;i<fixture.scores.length;i++){
  const frame=Float32Array.from({length:FRAME},(_,j)=>raw.readFloatLE((i*FRAME+j)*4));
  const out=detector.score(frame);assert.equal(out.quiet,fixture.quiet[i]);assert.equal(out.unfamiliar,fixture.novel[i]);
  if(!out.quiet)for(const [j,k] of ["primary","powerRatio","coherence"].entries())assert.ok(Math.abs(out[k]-fixture.scores[i][j])<1e-7*Math.max(1,Math.abs(fixture.scores[i][j])),k);
 }
});
