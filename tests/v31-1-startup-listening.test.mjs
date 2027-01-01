import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {createVoiceInitiative} from "../voice-initiative.mjs";
const ctx={setTimeout,clearTimeout};
vm.runInNewContext(readFileSync(new URL("../native-hearing.js",import.meta.url),"utf8"),ctx);
const flush=()=>new Promise(setImmediate);
function fixture(){
 let time=0,id=0,rec,release,initiative,interruptions=0,activity=0;const timers=new Map(),spoken=[],debug=[],instances=[];
 class SR{constructor(){rec=this;instances.push(this);}start(){this.onstart();}abort(){this.aborted=true;this.onend?.();}}
 const setTimer=(fn,ms)=>{timers.set(++id,{fn,at:time+ms});return id;},clearTimer=i=>timers.delete(i);
 const h=ctx.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,immediateListening:true,ultraEndpoint:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>{spoken.push(t);return new Promise(()=>{})},isBargeEcho:t=>ctx.AlfredNativeHearing.playbackEcho(t,["Good morning sir. How may I help?"]),onActivity:()=>{activity++;initiative?.activity();},onInterrupt:()=>{interruptions++;initiative?.activity();release?.(false);},onDebug:x=>debug.push(x),now:()=>time,delay:setTimer,cancel:clearTimer});
 const tick=async ms=>{const end=time+ms;for(let i=0;i<100;i++){await flush();const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end){time=end;return;}time=next[1].at;timers.delete(next[0]);next[1].fn();}throw Error("timer loop");};
 const result=(...texts)=>rec.onresult({results:texts.map(t=>Object.assign([{transcript:Array.isArray(t)?t[0]:t,confidence:.99}],{isFinal:!Array.isArray(t)}))});
 return {h,tick,result,debug,spoken,instances,rec:()=>rec,activity:()=>activity,interruptions:()=>interruptions,begin(){h.start();initiative=createVoiceInitiative({ready:()=>h.canInitiate(),greet:()=>"Good morning sir. How may I help?",speak:()=>h.runExclusive(()=>new Promise(r=>release=r)),readEvents:async()=>({events:[]}),decideFollowup:async()=>null,now:()=>time,setTimer,clearTimer});initiative.start();},finish(){release?.(true)},stop(){initiative?.stop();h.stop();}};
}
test("Apple service start alone cannot trigger greeting; accepting microphone audio is required",async()=>{
 const f=fixture();f.begin();await f.tick(2000);assert.equal(f.h.captureReady,false);assert.equal(f.h.canInitiate(),false);assert.equal(f.h.state,"LISTENING");f.rec().onaudiostart();await f.tick(1199);assert.equal(f.h.state,"LISTENING");await f.tick(401);assert.equal(f.h.state,"PROCESSING");assert.equal(f.rec().aborted,undefined);f.stop();
});
test("owner speech before startup greeting cancels it and routes once",async()=>{
 const f=fixture();f.begin();f.rec().onaudiostart();f.rec().onspeechstart();f.result("What is on my schedule");await flush();await f.tick(3000);assert.deepEqual(f.spoken,["What is on my schedule"]);assert.ok(f.activity()>0);assert.equal(f.interruptions(),0);f.stop();
});
test("during greeting warmup and playback, echo rejected and short owner greeting interrupts once",async()=>{
 for(const audible of [false,true]){
  const f=fixture();f.begin();f.rec().onaudiostart();await f.tick(1600);assert.equal(f.h.state,"PROCESSING");if(audible)f.h.markAudio();
  f.result("Good morning sir");assert.equal(f.interruptions(),0);
  f.result("Good morning sir","Hey Alfred");await flush();
  assert.equal(f.interruptions(),1);assert.deepEqual(f.spoken,["Hey Alfred"]);assert.equal(f.instances.length,1);assert.equal(f.rec().aborted,undefined);f.stop();
 }
});
test("capture loss during greeting cancels speech and immediately opens fresh microphone",async()=>{
 for(const event of ["onaudioend","onend"]){
  const f=fixture();f.begin();f.rec().onaudiostart();await f.tick(1600);f.h.markAudio();const old=f.rec();old[event]();assert.equal(f.interruptions(),1);await f.tick(event==="onaudioend"?180:0);assert.equal(f.interruptions(),1);assert.equal(f.instances.length,2);assert.equal(f.h.captureReady,false);old.onresult({results:[]});f.rec().onaudiostart();f.result("Tell me the time");await flush();assert.deepEqual(f.spoken,["Tell me the time"]);f.stop();
 }
});
test("a final transcript is valid capture evidence when audiostart is absent",async()=>{
 const f=fixture();f.begin();f.result("Tell me the time");await flush();assert.deepEqual(f.spoken,["Tell me the time"]);assert.equal(f.h.captureReady,true);await f.tick(3000);assert.equal(f.interruptions(),0);f.stop();
});
test("Apple app starts recognition before voice warmup and opts into capture readiness",()=>{
 const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/immediateListening:true/);
 assert.match(html,/nativeCapability\?\.state==="available"\)\{const hearing=startSelectedHearing\(\{gesture\}\);return hearing;\}\s*warmVoice\(\)/);
 assert.match(html,/const keepMicOpen=allowSystemRecognition&&typeof appleQuietMic!=="undefined"&&appleQuietMic/);
});

test("Apple final arriving after audioend is not lost to premature recognizer abort",async()=>{
 const f=fixture();f.begin();f.rec().onaudiostart();await f.tick(1600);f.h.markAudio();const r=f.rec();
 r.onaudioend();assert.equal(f.interruptions(),1);assert.equal(r.aborted,undefined);f.result("Tell me the time");await flush();
 assert.deepEqual(f.spoken,["Tell me the time"]);assert.equal(f.interruptions(),1);r.onend();f.stop();
});
