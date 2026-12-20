import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import "../pocket-voice-core.js";
const source=await readFile(new URL("../voice-capture.js",import.meta.url),"utf8");
const context=vm.createContext({setTimeout,clearTimeout});
vm.runInContext(source,context);
const P=globalThis.AlfredPocketVoice,rate=16000,frameSize=1024,dt=frameSize/rate;
const frame=v=>new Float32Array(frameSize).fill(v);
function trace({voicedFrames,interrupting=false}){
 const d=context.createUtteranceDetector(rate);
 for(let i=0;i<5;i++)assert.equal(d.push(frame(0)),null);
 for(let i=0;i<voicedFrames;i++)assert.equal(d.push(frame(.04),{interrupting}),null);
 for(let quiet=1;quiet<30;quiet++){
  const utterance=d.push(frame(0),{interrupting});
  if(utterance)return {ms:Math.round(quiet*dt*1000),voicedFrames:utterance.filter(x=>x[0]>.02).length};
 }
 assert.fail("not finalized");
}
test("synthetic utterance endpoints are faster in normal conversation and barge-in without dropping voiced frames",()=>{
 const cases=[{voicedFrames:8,interrupting:false,old:.70,expected:576},{voicedFrames:8,interrupting:true,old:.70,expected:384},{voicedFrames:23,interrupting:false,old:.85,expected:704},{voicedFrames:23,interrupting:true,old:.85,expected:576}];
 const out=cases.map(c=>{const r=trace(c);assert.equal(r.voicedFrames,c.voicedFrames);assert.equal(r.ms,c.expected);const oldMs=Math.round(Math.ceil(c.old/dt)*dt*1000);assert.ok(r.ms<oldMs);return {voicedFrames:c.voicedFrames,interrupting:c.interrupting,baselineMs:oldMs,updatedMs:r.ms};});
 console.log("synthetic endpoint latency",JSON.stringify(out));
});
test("short noise still fails voiced minimum and ordinary within-sentence pause keeps both phrases",()=>{
 const d=context.createUtteranceDetector(rate);assert.equal(d.push(frame(.05),{interrupting:true}),null);
 for(let i=0;i<20;i++)assert.equal(d.push(frame(0),{interrupting:true}),null);
 assert.equal(d.speaking,false);
 const e=context.createUtteranceDetector(rate);
 for(let i=0;i<7;i++)e.push(frame(.04));
 for(let i=0;i<5;i++)assert.equal(e.push(frame(0)),null);
 for(let i=0;i<9;i++)assert.equal(e.push(frame(.04)),null);
 let result=null;for(let i=0;i<9;i++)result=e.push(frame(0))||result;
 assert.equal(result.filter(x=>x[0]>.02).length,16);
});
test("steady playback never changes gain or pauses on acoustic activity",()=>{
 const nodes=[];let gain;
 const c={currentTime:1,destination:{},createBuffer(_c,n,r){return {duration:n/r,getChannelData:()=>new Float32Array(n)};},createBufferSource(){const node={connect(){},disconnect(){},start(at){this.at=at},stop(){this.stopped=true}};nodes.push(node);return node;},createGain(){gain={gain:{value:0},connect(){},disconnect(){}};return gain;},createDynamicsCompressor(){return {threshold:{},knee:{},ratio:{},attack:{},release:{},connect(){},disconnect(){}};}};
 const player=new P.StreamPlayer(c,{prebuffer:0});
 player.push(frame(.2));assert.equal(gain.gain.value,1.18);const before=player.next;
 assert.equal(player.setDucked,undefined);
 player.push(frame(.2));assert.equal(gain.gain.value,1.18);
 assert.equal(nodes[1].at,before);assert.ok(nodes.every(x=>!x.stopped));
 player.cancel();assert.ok(nodes.every(x=>x.stopped));
});
test("actual microphone capture never lowers volume or cancels another reply on acoustic activity",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const begin=html.indexOf("    function capture(frame) {"),end=html.indexOf("\n\n    let node;",begin);assert.ok(begin>=0&&end>begin);
 const events=[];const player={setDucked:()=>assert.fail("volume change")};
 const s=vm.createContext({active:true,id:1,session:1,speaking:true,processing:true,verifiedMode:false,detector:context.createUtteranceDetector(rate),performance:{now:()=>1000},fastSpeechQueue:{running:false},pocketPlayer:player,initiative:{sound(){events.push("initiative")}},startup:{ready:true},duplex:{submit(){events.push("submit");return Promise.resolve(false);}},cancelClone:()=>assert.fail("acoustic cancellation")});
 vm.runInContext(html.slice(begin,end),s);
 for(let i=0;i<3;i++)s.capture(frame(.04));assert.deepEqual(events,[]);
 for(let i=0;i<6;i++)s.capture(frame(0));assert.deepEqual(events,["submit"]);
 assert.doesNotMatch(html,/bargeDucking|setDucked|duckToken/);
 assert.match(html,/voice-capture\.js\?v=10/);assert.match(html,/pocket-voice-core\.js\?v=8/);
 assert.match(html,/verify:frames=>verifiedMode\?ownerSpeakerRequest\("turn"/);
 assert.match(html,/route:\(text,metadata\)=>handleAlfredTranscript\(id,text,metadata.ownerVerified\)/);
});
