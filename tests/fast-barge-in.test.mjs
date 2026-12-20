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
function timers(){
 let next=0;const jobs=new Map();
 return {jobs,setTimer(fn,ms){assert.equal(ms,3000);jobs.set(++next,fn);return next;},clearTimer(id){jobs.delete(id);},expire(){for(const [id,fn] of [...jobs]){jobs.delete(id);fn();}}};
}
test("ducking is bounded, reversible and stale results cannot touch the newer player",()=>{
 const t=timers(),events=[];
 const a={setDucked:x=>events.push(["a",x])},b={setDucked:x=>events.push(["b",x])};let player=a;
 const d=context.createBargeDucking({getPlayer:()=>player,...t});
 const one=d.begin();assert.deepEqual(events,[["a",true]]);
 const renewed=d.begin();assert.equal(d.finish(one),false);assert.equal(t.jobs.size,1);
 player=b;const two=d.begin();assert.deepEqual(events,[["a",true],["a",true],["a",false],["b",true]]);
 assert.equal(d.finish(renewed),false);t.expire();assert.deepEqual(events.at(-1),["b",false]);assert.equal(d.finish(two),false);
 const three=d.begin();assert.equal(d.finish(three),true);assert.equal(t.jobs.size,0);
});
test("player gain drops promptly without stopping PCM and restores baseline on rejection",()=>{
 const nodes=[],targets=[];let gain;
 const c={currentTime:1,destination:{},createBuffer(_c,n,r){return {duration:n/r,getChannelData:()=>new Float32Array(n)};},createBufferSource(){const node={connect(){},disconnect(){},start(at){this.at=at},stop(){this.stopped=true}};nodes.push(node);return node;},createGain(){gain={gain:{value:0,cancelScheduledValues(){},setTargetAtTime(v,at,time){targets.push([v,at,time]);}},connect(){},disconnect(){}};return gain;},createDynamicsCompressor(){return {threshold:{},knee:{},ratio:{},attack:{},release:{},connect(){},disconnect(){}};}};
 const player=new P.StreamPlayer(c,{prebuffer:0});
 player.push(frame(.2));assert.equal(gain.gain.value,1.18);const before=player.next;
 player.setDucked(true);assert.deepEqual(targets,[[.16,1,.025]]);
 assert.equal(player.next,before);assert.equal(nodes[0].stopped,undefined);player.push(frame(.2));
 player.setDucked(false);assert.deepEqual(targets.at(-1),[1.18,1,.025]);assert.equal(nodes[1].stopped,undefined);
 player.cancel();assert.ok(nodes.every(x=>x.stopped));player.setDucked(true);assert.equal(targets.length,2);
});
test("actual microphone capture ducks before recognition, then restores on ignored speech without cancelling",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const begin=html.indexOf("    function capture(frame) {"),end=html.indexOf("\n\n    let node;",begin);assert.ok(begin>=0&&end>begin);
 const events=[],t=timers(),player={setDucked:x=>events.push(["duck",x])};let release;
 const s=vm.createContext({active:true,id:1,session:1,speaking:true,processing:true,verifiedMode:false,detector:context.createUtteranceDetector(rate),performance:{now:()=>1000},fastSpeechQueue:{running:false},pocketPlayer:player,acousticDucking:true,duckAttempted:false,duckToken:null,bargeDucking:context.createBargeDucking({getPlayer:()=>player,...t}),conversationAttention:{aside:false},voiceFocusMode:false,initiative:{sound(){events.push(["initiative"])}},duplex:{submit(){events.push(["submit"]);return new Promise(r=>release=r);}}});
 vm.runInContext(html.slice(begin,end),s);
 for(let i=0;i<3;i++)s.capture(frame(.04));
 assert.deepEqual(events,[["duck",true]]);
 for(let i=0;i<6;i++)s.capture(frame(0));
 assert.deepEqual(events,[["duck",true],["submit"]]);
 release(false);await new Promise(r=>setImmediate(r));assert.deepEqual(events,[["duck",true],["submit"],["duck",false]]);
 assert.equal(t.jobs.size,0);
 assert.match(html,/voice-capture\.js\?v=9/);assert.match(html,/pocket-voice-core\.js\?v=7/);
 assert.match(html,/verify:frames=>verifiedMode\?ownerSpeakerRequest\("turn"/);
 assert.match(html,/route:\(text,metadata\)=>handleAlfredTranscript\(id,text,metadata.ownerVerified\)/);
});
