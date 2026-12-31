import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const ctx={setTimeout,clearTimeout};ctx.globalThis=ctx;
vm.runInNewContext(await readFile(new URL("../native-hearing.js",import.meta.url),"utf8"),ctx);
const {probe,install,create}=ctx.AlfredNativeHearing;
class SR{static instances=[];static async available(o){assert.equal(o.processLocally,true);return "available"};constructor(){this.processLocally=false;SR.instances.push(this)}start(){assert.equal(this.processLocally,true);this.onstart?.()}abort(){this.onend?.()}}
test("does not select Web Speech without local-only guarantee",async()=>{
 class Remote{static async available(){throw Error("must not call")}}
 assert.equal((await probe({webkitSpeechRecognition:Remote})).state,"unsupported");
 assert.equal((await probe({})).state,"unsupported");
 assert.equal((await probe({SpeechRecognition:SR})).state,"available");
});
test("download capability is explicit, no microphone start",async()=>{
 class Download extends SR{static async available(){return "downloadable"}static async install(o){return o.processLocally}}
 assert.equal((await probe({SpeechRecognition:Download})).state,"downloadable");
 assert.equal(await install(Download),true);
});
const flush=()=>new Promise(setImmediate);
function harness(){
 let timers=new Map(),id=0,spoken=[],statuses=[],faults=[],release;
 const engine=create({SR,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>release=r)},onStatus:t=>statuses.push(t),onFault:t=>faults.push(t),delay:f=>{timers.set(++id,f);return id},cancel:i=>timers.delete(i)});
 return {engine,spoken,statuses,faults,finish:()=>release?.(),run(){const tasks=[...timers.values()];timers.clear();tasks.forEach(f=>f())},last:()=>SR.instances.at(-1)};
}
function result(r,t,final=true){r.onresult({resultIndex:0,results:[Object.assign([{transcript:t}],{isFinal:final})]})}
test("one final result routes once; no mic during reply; rearm after playback",async()=>{
 const h=harness();assert.equal(h.engine.start(),true);const r=h.last();
 result(r,"partial",false);assert.equal(h.spoken.length,0);
 result(r,"hello");result(r,"duplicate");await flush();assert.deepEqual(h.spoken,["hello"]);h.run();assert.equal(h.last(),r);
 h.finish();await flush();h.run();assert.notEqual(h.last(),r);assert.equal(h.last().processLocally,true);
 h.engine.stop();
});
test("stop invalidates queued response and stale events",async()=>{
 const h=harness();h.engine.start();const r=h.last();result(r,"hello");h.engine.stop();await flush();assert.equal(h.spoken.length,0);r.onend();h.run();assert.equal(h.engine.active,false);
});
test("permission or network errors fail closed",()=>{
 const h=harness();h.engine.start();h.last().onerror({error:"not-allowed"});assert.equal(h.engine.active,false);assert.match(h.faults[0],/not-allowed/);h.run();
});
test("bounded restart after silence",()=>{
 const h=harness();h.engine.start();for(let i=0;i<3;i++){h.last().onerror({error:"no-speech"});h.run()}assert.equal(h.engine.active,false);assert.match(h.faults[0],/silence/);
});
test("index uses original turn router and refuses to bypass speaker verification",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/speaker.configured===true\|\|localStorage.getItem\("alfred-owner-enrolled"\)/);
 assert.match(html,/route:text=>current\(\)\?handleAlfredTranscript\(id,text,false\)/);
 assert.match(html,/respond:text=>submitVoiceTurn\(id,async\(\)=>text\)/);
 assert.match(html,/nativeHearing\?\.stop\(\)/);
});

test("diagnostics report exact local availability and assignment error without text",async()=>{
 const logs=[];
 await probe({SpeechRecognition:SR},p=>logs.push(p));
 assert.equal(logs[0].speechRecognition,true);
 assert.equal(logs.at(-1).availableResult,"available");
 class Reject extends SR{static async available(){throw new TypeError("no")}}
 await probe({webkitSpeechRecognition:Reject},p=>logs.push(p));
 assert.equal(logs.at(-1).processLocally,"error");
 assert.equal(logs.at(-1).capabilityError,"TypeError");
});
test("unchanged interim commits once after 750 ms; changed text resets timer",async()=>{
 let n=0,clock=0,timers=new Map(),replies=[],debug=[];
 const tick=ms=>{clock+=ms;for(const [i,t] of [...timers])if(t.at<=clock&&timers.delete(i))t.fn()};
 let finish;
 const engine=create({SR,route:t=>t,respond:t=>{replies.push(t);return new Promise(r=>finish=r)},now:()=>clock,onDebug:p=>debug.push(p),delay:(fn,ms)=>{timers.set(++n,{fn,at:clock+ms});return n},cancel:i=>timers.delete(i)});
 engine.start();let r=SR.instances.at(-1);
 r.onspeechstart();assert.equal(engine.canInitiate(),false);
 result(r,"Alfred",false);tick(400);result(r,"Alfred status",false);tick(400);result(r,"Alfred status",false);
 tick(349);await flush();assert.equal(replies.length,0);tick(1);await flush();
 assert.deepEqual(replies,["Alfred status"]);assert.equal(engine.state,"PROCESSING");
 result(r,"Alfred status report",true);await flush();assert.equal(replies.length,1);
 engine.markAudio(clock+100);assert.equal(engine.state,"SPEAKING");assert.equal(debug.at(-1).latencyMs,850);
 engine.markAudio(clock+200);assert.equal(debug.at(-1).latencyMs,undefined);
 assert.equal(engine.interrupt(),true);tick(0);assert.equal(engine.state,"LISTENING");
 finish();await flush();engine.stop();
 assert.ok(debug.every(x=>!JSON.stringify(x).includes("Alfred status")));
});
test("proactive playback locks native recognition and re-arms after completion",async()=>{
 const h=harness();h.engine.start();const r=h.last();
 r.onspeechstart();assert.equal(h.engine.canInitiate(),false);
 result(r,"words",false);assert.equal(await h.engine.runExclusive(()=>true),false);
 h.engine.stop();h.engine.start();let resolve;
 const task=h.engine.runExclusive(()=>new Promise(r=>resolve=r));
 assert.equal(h.engine.state,"PROCESSING");assert.equal(h.engine.canInitiate(),false);
 h.engine.markAudio();assert.equal(h.engine.state,"SPEAKING");
 resolve(true);assert.equal(await task,true);h.run();assert.equal(h.engine.state,"LISTENING");h.engine.stop();
});
test("echo and calibrated sustained bleed gate reject isolated spikes",()=>{
 const {likelyEcho,createBleedGate}=ctx.AlfredNativeHearing;
 assert.equal(likelyEcho("system online and ready","Alfred system online and ready"),true);
 assert.equal(likelyEcho("stop","stop"),false);
 assert.equal(likelyEcho("what is my schedule","Alfred system online and ready"),false);
 const g=createBleedGate();
 assert.equal(g.sample(.03,0),false);assert.equal(g.sample(.04,200),false);
 assert.equal(g.sample(.2,250),false);assert.equal(g.sample(.02,350),false);
 assert.equal(g.sample(.2,400),false);assert.equal(g.sample(.2,549),false);
 assert.equal(g.sample(.2,550),true);assert.equal(g.sample(.2,800),false);
});
