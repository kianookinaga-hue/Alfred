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
 let timers=new Map(),id=0,spoken=[],statuses=[],faults=[],release,clock=0;
 const engine=create({SR,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>release=r)},onStatus:t=>statuses.push(t),onFault:t=>faults.push(t),now:()=>clock,delay:f=>{timers.set(++id,f);return id},cancel:i=>timers.delete(i)});
 return {engine,spoken,statuses,faults,advance:ms=>clock+=ms,finish:()=>release?.(),run(){const tasks=[...timers.values()];timers.clear();tasks.forEach(f=>f())},last:()=>SR.instances.at(-1)};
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
 assert.equal(engine.canInitiate(),false);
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
 h.engine.stop();h.engine.start();assert.equal(h.engine.canInitiate(),false);h.advance(1200);let resolve;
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


test("a pause during active speech cannot submit a clipped request",async()=>{
 let clock=0,seq=0,timers=new Map(),spoken=[],debug=[];
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR,route:t=>t,respond:t=>spoken.push(t),now:()=>clock,onDebug:p=>debug.push(p),delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 engine.start();const r=SR.instances.at(-1);r.onspeechstart();result(r,"Alfred can you",false);
 tick(2000);await flush();assert.deepEqual(spoken,[]);assert.equal(debug.at(-1).speechActive,true);
 result(r,"Alfred can you tell me the time",false);r.onspeechend();tick(749);await flush();assert.deepEqual(spoken,[]);
 tick(1);await flush();assert.deepEqual(spoken,["Alfred can you tell me the time"]);engine.stop();
});
test("natural silence rearms repeatedly but rapid recognizer failures remain bounded",()=>{
 const h=harness();h.engine.start();
 for(let i=0;i<8;i++){h.advance(8000);h.last().onerror({error:"no-speech"});h.run();assert.equal(h.engine.active,true);}
 assert.deepEqual(h.faults,[]);
 for(let i=0;i<3;i++){h.last().onerror({error:"no-speech"});h.run();}
 assert.equal(h.engine.active,false);assert.equal(h.faults.length,1);
});
test("speech-end reanchors an already running interim timer",async()=>{
 let clock=0,seq=0,timers=new Map(),spoken=[];
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR,route:t=>t,respond:t=>spoken.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 engine.start();const r=SR.instances.at(-1);result(r,"tell me the status",false);tick(500);r.onspeechend();tick(250);await flush();assert.deepEqual(spoken,[]);
 tick(500);await flush();assert.deepEqual(spoken,["tell me the status"]);engine.stop();
});
test("a rejected echo does not release proactive lock during active speech",()=>{
 let clock=0;const engine=create({SR,route:t=>t,respond:()=>{},now:()=>clock,isEcho:()=>true});
 engine.start();const r=SR.instances.at(-1);r.onspeechstart();result(r,"echo",false);clock=2000;assert.equal(engine.canInitiate(),false);r.onspeechend();clock=3199;assert.equal(engine.canInitiate(),false);clock=3200;assert.equal(engine.canInitiate(),true);engine.stop();
});

test("native fallback diagnostics report the actual decoder and recognition outcome without native mic monitoring",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("const nativeDebug="),html.indexOf("let nativeMonitor=null"));
 let text="",started=0;
 const fake={set textContent(value){text=value}};
 const {report,debug}=new Function("el","startNativeBargeMonitor","stopNativeBargeMonitor","performance","nativeMode",source+";return {report:nativeReport,debug:nativeDebug}")(()=>fake,()=>started++,()=>{},performance,true);
 report({path:"local-fallback",state:"LISTENING",requestedModel:"moonshine",localModel:"tiny",localModelState:"ready"});
 report({state:"PROCESSING",lastRecognitionMs:612,lastRecognitionAccepted:true});
 report({state:"SPEAKING"});
 assert.equal(started,0);assert.equal(debug.localModel,"tiny");assert.equal(JSON.parse(text).lastRecognitionMs,612);
 assert.match(html,/nativeReport\(\{localModel:quality,localModelState:state\}\)/);
 assert.match(html,/nativeReport\(\{lastRecognitionMs:ms,lastRecognitionAccepted:accepted,state:fallbackState\(\)\}\)/);
 assert.match(html,/debugFallback=nativeMode&&nativeDebug.path==="local-fallback"/);
});
