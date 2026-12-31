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
