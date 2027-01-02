import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const ctx={setTimeout,clearTimeout,URLSearchParams};ctx.globalThis=ctx;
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
function harness(Recognizer=SR,allowSystemRecognition=false){
 let timers=new Map(),id=0,spoken=[],statuses=[],faults=[],release,clock=0;
 const engine=create({SR:Recognizer,allowSystemRecognition,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>release=r)},onStatus:t=>statuses.push(t),onFault:t=>faults.push(t),now:()=>clock,delay:f=>{timers.set(++id,f);return id},cancel:i=>timers.delete(i)});
 return {engine,spoken,statuses,faults,advance:ms=>clock+=ms,finish:()=>release?.(),run(){const tasks=[...timers.values()];timers.clear();tasks.forEach(f=>f())},last:()=>Recognizer.instances.at(-1)};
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

class AppleSR{
 static instances=[];
 constructor(){AppleSR.instances.push(this)}
 start(){assert.equal("processLocally" in this,false);this.started=true;this.onstart?.()}
 abort(){this.aborted=true;this.onend?.()}
}
test("Apple capability probe is separate and never starts or constructs a recognizer",async()=>{
 const messages=[],before=AppleSR.instances.length;
 const info=ctx.AlfredNativeHearing.probeApple({webkitSpeechRecognition:AppleSR},p=>messages.push(p));
 assert.equal(info.state,"available");assert.equal(info.policy,"apple-system");
 assert.equal(AppleSR.instances.length,before);
 assert.equal(messages.at(-1).processLocally,"not-enforced");
 assert.equal(messages.at(-1).speechProcessing,"system-may-be-remote");
 assert.equal(ctx.AlfredNativeHearing.probeApple({SpeechRecognition:SR}).state,"unsupported");
 assert.equal((await probe({webkitSpeechRecognition:AppleSR})).state,"unsupported");
 const strict=harness(AppleSR);assert.equal(strict.engine.start(),false);assert.equal(strict.last().started,undefined);
});
test("opted-in Apple recognition restarts after responses and normal silence",async()=>{
 const h=harness(AppleSR,true);assert.equal(h.engine.start(),true);
 const r=h.last();result(r,"Hey Alfred");await flush();
 assert.deepEqual(h.spoken,["Hey Alfred"]);assert.equal(r.aborted,true);
 h.finish();await flush();h.run();assert.notEqual(h.last(),r);assert.equal(h.last().started,true);
 for(let i=0;i<5;i++){h.advance(5000);h.last().onerror({error:"no-speech"});h.run();}
 assert.equal(h.engine.state,"LISTENING");assert.equal(h.faults.length,0);h.engine.stop();
});
test("Apple interruption invalidates the old turn and rearms without duplicate results",async()=>{
 const h=harness(AppleSR,true);h.engine.start();const old=h.last();
 result(old,"Tell me something");await flush();h.engine.markAudio();
 assert.equal(h.engine.interrupt(),true);h.run();assert.equal(h.engine.state,"LISTENING");
 const newMic=h.last();assert.notEqual(newMic,old);result(old,"stale");h.finish();await flush();
 assert.deepEqual(h.spoken,["Tell me something"]);assert.equal(h.last(),newMic);h.engine.stop();
});
test("Apple proactive speech respects quiet time and reopens the mic after playback",async()=>{
 const h=harness(AppleSR,true);h.engine.start();const old=h.last();
 assert.equal(h.engine.canInitiate(),false);h.advance(1200);assert.equal(h.engine.canInitiate(),true);
 old.onspeechstart();assert.equal(await h.engine.runExclusive(()=>true),false);
 old.onspeechend();h.advance(1200);let finish;
 const play=h.engine.runExclusive(()=>new Promise(r=>finish=r));assert.equal(old.aborted,true);
 h.engine.markAudio();assert.equal(h.engine.state,"SPEAKING");assert.equal(h.engine.canInitiate(),false);
 finish(true);assert.equal(await play,true);h.run();assert.equal(h.engine.state,"LISTENING");assert.notEqual(h.last(),old);h.engine.stop();
});
test("Apple errors are fail-closed and never restart without a new manual session",()=>{
 const h=harness(AppleSR,true);h.engine.start();const r=h.last();r.onerror({error:"not-allowed"});
 h.run();assert.equal(h.engine.active,false);assert.equal(h.last(),r);assert.match(h.faults[0],/not-allowed/);
});
test("Apple UI requires consent before starting and uses the existing local fallback when unsupported",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const snippet=html.slice(html.indexOf("function activationNeeded("),html.indexOf("async function startBarge("));
 let calls=0,fallback=0,opts;
 const factory=new Function("AlfredNativeHearing","startBarge","nativeReport","nativeStatus","setVoiceAudioSession","notice","prewarmVoice","el","window","document", "const AlfredVoice={createVoiceInitiative:()=>({start(){}})},subscribeLiveAwareness=()=>{},nativeMode=true,appleSpeechMode=true;let voiceInitiative,appleSpeechConsent=false,nativeCapability={state:'available',policy:'apple-system',SR:1},nativeHearing,session=1,active=true;"+snippet+";return {start:startSelectedHearing,consent(){appleSpeechConsent=true},unsupported(){nativeCapability={state:'unsupported',reason:'Unavailable'}}}");
 const runtime=factory({create:o=>{opts=o;return {start(){calls++;return true}}}},()=>{fallback++;return true},()=>{},()=>{},()=>{},()=>{},()=>{},()=>({checked:false}),{}, {hidden:false});
 await assert.rejects(()=>runtime.start({gesture:true}),/Consent|consent|Accept/);assert.equal(calls,0);
 runtime.consent();assert.equal(await runtime.start({gesture:true}),true);assert.equal(opts.allowSystemRecognition,true);assert.equal(calls,1);
 runtime.unsupported();assert.equal(await runtime.start({gesture:true}),true);assert.equal(fallback,1);
 assert.match(html,/AlfredNativeHearing\.selectMode\(window,location.search,hybridMode\)/);
 assert.match(html,/Audio may be sent to Apple or the browser's speech service/);
 assert.match(html,/consent.checked=appleSpeechConsent=prefs.consent/);
 assert.match(html,/if\(!appleSpeechConsent\)\{voiceSession.fault\(\)/);
});
test("Apple capability does not bypass owner voice verification",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const snippet=html.slice(html.indexOf("async function prepareNativeHearing("),html.indexOf("function activationNeeded("));
 for(const [configured,enrolled] of [[true,false],[false,true],[false,false]]){
  const prepare=new Function("AlfredNativeHearing","ownerSpeakerRequest","getAccessKey","localStorage","nativeReport","nativeStatus","el","window","const appleSpeechMode=true;let nativePreparing=false,nativeCapability=null,appleSpeechConsent=false;"+snippet+";return async()=>{await prepareNativeHearing();return nativeCapability}");
  const out=await prepare({probeApple:()=>({state:"available",policy:"apple-system",SR:AppleSR})},async()=>({configured}),()=>"",{getItem:()=>enrolled?"1":null},()=>{},()=>{},()=>({}),{})();
  assert.equal(out.state,configured||enrolled?"unsupported":"available");
 }
});

function quietHarness(isBargeEcho=()=>false){
 let clock=0,seq=0,release,timers=new Map(),spoken=[],stops=0;
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,onInterrupt:()=>stops++,isBargeEcho,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>release=r)},now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:i=>timers.delete(i)});
 const tick=ms=>{clock+=ms;for(const [i,t] of [...timers])if(t.at<=clock&&timers.delete(i))t.fn()};
 return {engine,spoken,last:()=>AppleSR.instances.at(-1),finish:()=>release?.(),tick,stops:()=>stops};
}
const speechResults=(r,...texts)=>r.onresult({results:texts.map(t=>Object.assign([{transcript:Array.isArray(t)?t[0]:t}],{isFinal:!Array.isArray(t)}))});
test("quiet Apple session keeps the mic open across replies and drops accumulated playback-era text",async()=>{
 const h=quietHarness(t=>ctx.AlfredNativeHearing.playbackEcho(t,["this is Alfred speaking"]));h.engine.start();const r=h.last();assert.equal(r.continuous,true);
 speechResults(r,"Hey Alfred");await flush();h.engine.markAudio();
 assert.equal(r.aborted,undefined);
 speechResults(r,"Hey Alfred",["this is Alfred speaking"]);
 h.finish();await flush();h.tick(400);
 speechResults(r,"Hey Alfred","this is Alfred speaking");await flush();
 assert.deepEqual(h.spoken,["Hey Alfred"]);assert.equal(h.last(),r);
 speechResults(r,"Hey Alfred","this is Alfred speaking","What time is it");await flush();
 assert.deepEqual(h.spoken,["Hey Alfred","What time is it"]);h.finish();await flush();
 h.engine.stop();assert.equal(r.aborted,true);
});
test("quiet Apple mode supports explicit spoken interruption without reopening recognition",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();
 speechResults(r,"Tell me a story");await flush();h.engine.markAudio();
 speechResults(r,"Tell me a story","Alfred, stop");
 assert.equal(h.stops(),1);assert.equal(h.engine.state,"LISTENING");assert.equal(h.last(),r);
 h.finish();await flush();h.tick(400);speechResults(r,"Tell me a story","Alfred, stop","Hello again");await flush();
 assert.deepEqual(h.spoken,["Tell me a story","Hello again"]);h.finish();await flush();h.engine.stop();
});
test("quiet Apple mic only restarts if the system ends the session during an answer",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();speechResults(r,"Hello");await flush();h.engine.markAudio();
 r.onend();h.tick(1000);assert.equal(h.last(),r);h.finish();await flush();h.tick(240);assert.notEqual(h.last(),r);h.engine.stop();
});
test("quiet Apple mode does not start proactive speech over interim text and needs no new mic after initiative",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();h.tick(1200);speechResults(r,["hello"]);
 assert.equal(h.engine.canInitiate(),false);speechResults(r);h.tick(1200);
 assert.equal(h.engine.canInitiate(),true);let finish;const play=h.engine.runExclusive(()=>new Promise(r=>finish=r));h.engine.markAudio();assert.equal(r.aborted,undefined);
 finish(true);await play;assert.equal(h.last(),r);assert.equal(h.engine.state,"LISTENING");h.engine.stop();
});
test("keep-mic-open is refused without explicit Apple system permission",()=>{
 const engine=create({SR,keepMicOpen:true,route:t=>t,respond:()=>{}});engine.start();assert.equal(SR.instances.at(-1).continuous,false);engine.stop();
});

test("quiet natural interruption accepts stable interim speech and keeps its final slot",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();
 speechResults(r,"Tell me a story");await flush();h.engine.markAudio();
 speechResults(r,"Tell me a story",["actually can you"]);assert.equal(h.stops(),0);
 h.tick(130);speechResults(r,"Tell me a story",["actually can you tell me"]);assert.equal(h.stops(),1);assert.equal(h.engine.state,"LISTENING");
 h.finish();await flush();speechResults(r,"Tell me a story","actually can you tell me the time");await flush();
 assert.deepEqual(h.spoken,["Tell me a story","actually can you tell me the time"]);assert.equal(h.last(),r);h.finish();await flush();h.engine.stop();
});
test("quiet mode recognizes a final interruption even after the same interim result was seen",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();
 speechResults(r,"Tell me a story");await flush();h.engine.markAudio();
 speechResults(r,"Tell me a story",["what time"]);assert.equal(h.stops(),0);
 speechResults(r,"Tell me a story","what time is it");await flush();
 assert.equal(h.stops(),1);assert.deepEqual(h.spoken,["Tell me a story","what time is it"]);h.finish();await flush();h.engine.stop();
});
test("short interim stop interrupts without requiring the name or creating another reply",async()=>{
 const h=quietHarness();h.engine.start();const r=h.last();speechResults(r,"Tell me a story");await flush();h.engine.markAudio();
 speechResults(r,"Tell me a story",["wait"]);assert.equal(h.stops(),1);h.finish();await flush();
 speechResults(r,"Tell me a story","wait");await flush();assert.deepEqual(h.spoken,["Tell me a story"]);h.engine.stop();
});
test("playback text matching rejects short and repeated interim echoes without blocking an unrelated question",async()=>{
 const echo=ctx.AlfredNativeHearing.playbackEcho,spoken=["We have plenty of time to finish your build, sir."];
 assert.equal(echo("we have plenty",spoken),true);assert.equal(echo("plenty of time",spoken),true);
 assert.equal(echo("what is the weather",spoken),false);
 const h=quietHarness(text=>echo(text,spoken));h.engine.start();const r=h.last();speechResults(r,"Tell me about the build");await flush();h.engine.markAudio();
 speechResults(r,"Tell me about the build",["we have plenty"]);h.tick(200);
 speechResults(r,"Tell me about the build","we have plenty of time");await flush();
 assert.equal(h.stops(),0);h.finish();await flush();h.engine.stop();
});

test("V14 high-confidence exact quiet acknowledgment commits 350ms after speechend, ignores its late final, and reports measured stages",async()=>{
 let clock=0,seq=0,release,spoken=[],debug=[],timers=new Map(),interruptions=0;
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>release=r)},onInterrupt:()=>interruptions++,now:()=>clock,onDebug:p=>debug.push(p),delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 engine.start();const r=AppleSR.instances.at(-1);
 const partial=(t,confidence)=>r.onresult({results:[Object.assign([{transcript:t,confidence}],{isFinal:false})]});
 r.onspeechstart();partial("Hey Alfred",.95);tick(900);await flush();assert.deepEqual(spoken,[]);
 r.onspeechend();tick(349);await flush();assert.deepEqual(spoken,[]);
 tick(1);await flush();assert.deepEqual(spoken,["Hey Alfred"]);
 assert.equal(debug.at(-1).recognitionMs,350);assert.equal(debug.at(-1).endpointSource,"speechend");
 tick(200);engine.markStage("firstTextMs");tick(50);engine.markStage("firstSynthesisMs");tick(300);engine.markStage("firstPCMms");
 engine.markAudio(clock+15);assert.equal(debug.at(-1).latencyMs,915);
 assert.deepEqual(JSON.parse(JSON.stringify(debug.at(-1).turnTiming)),{firstTextMs:200,firstSynthesisMs:250,firstPCMms:550,commitToAudioMs:565});
 speechResults(r,"Hey Alfred");assert.equal(interruptions,0);
 release();await flush();tick(400);speechResults(r,"Hey Alfred","What time is it?");await flush();assert.deepEqual(spoken,["Hey Alfred","What time is it?"]);engine.stop();release();
});

test("V14 quiet requests and uncertain acknowledgments wait for final; resumed speech cancels the fast timer",async()=>{
 let clock=0,seq=0,timers=new Map(),spoken=[];
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>spoken.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 engine.start();const r=AppleSR.instances.at(-1);
 const partial=(t,confidence)=>r.onresult({results:[Object.assign([{transcript:t,confidence}],{isFinal:false})]});
 r.onspeechstart();partial("Hey Alfred",.4);r.onspeechend();tick(1000);await flush();assert.deepEqual(spoken,[]);
 partial("Hey Alfred",.95);r.onspeechend();tick(200);r.onspeechstart();partial("Hey Alfred set a timer",.99);tick(1000);r.onspeechend();tick(1000);await flush();assert.deepEqual(spoken,[]);
 speechResults(r,"Hey Alfred set a timer for five minutes");await flush();assert.deepEqual(spoken,["Hey Alfred set a timer for five minutes"]);engine.stop();
});

test("V14 explicit speechend and a punctuated native question use the 350ms fast path; incomplete text retains 750ms",async()=>{
 let clock=0,seq=0,spoken=[],timers=new Map();
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR,route:t=>t,respond:t=>spoken.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 engine.start();let r=SR.instances.at(-1);r.onspeechstart();result(r,"What's the time?",false);r.onspeechend();tick(349);await flush();assert.equal(spoken.length,0);tick(1);await flush();assert.deepEqual(spoken,["What's the time?"]);engine.stop();
 engine.start();r=SR.instances.at(-1);r.onspeechstart();result(r,"Could you tell me the",false);r.onspeechend();tick(350);await flush();assert.equal(spoken.length,1);engine.stop();
});

test("V15 only advances a very confident pre-end-stable local acknowledgment to 250ms",async()=>{
 let clock=0,seq=0,spoken=[],timers=new Map();
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>spoken.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 const start=(confidence,preEnd)=>{engine.start();let r=AppleSR.instances.at(-1);r.onspeechstart();r.onresult({results:[Object.assign([{transcript:"Hey Alfred",confidence}],{isFinal:false})]});tick(preEnd);r.onspeechend();return r};
 start(.98,250);tick(249);await flush();assert.equal(spoken.length,0);tick(1);await flush();assert.equal(spoken.length,1);engine.stop();
 start(.90,250);tick(250);await flush();assert.equal(spoken.length,1);tick(100);await flush();assert.equal(spoken.length,2);engine.stop();
 start(.98,50);tick(250);await flush();assert.equal(spoken.length,2);tick(100);await flush();assert.equal(spoken.length,3);engine.stop();
 const r=start(.98,250);tick(200);r.onresult({results:[Object.assign([{transcript:"Hey Alfred",confidence:.9}],{isFinal:false})]});tick(50);await flush();assert.equal(spoken.length,3);tick(100);await flush();assert.equal(spoken.length,4);engine.stop();
});

test("V16 recognizer startup timing measures actual onstart, not the start request",()=>{
 let clock=10;const debug=[];
 class Delayed extends SR{start(){assert.equal(this.processLocally,true)}}
 const engine=create({SR:Delayed,route:t=>t,respond:()=>{},now:()=>clock,onDebug:p=>debug.push(p)});
 assert.equal(engine.start(),true);
 assert.ok(debug.every(p=>p.recognizerStartupMs===undefined));
 clock=185;Delayed.instances.at(-1).onstart();
 assert.equal(debug.at(-1).recognizerStartupMs,175);assert.equal(debug.at(-1).state,"LISTENING");
 engine.stop();
});

test("V17 remembers the Apple options, but a new browser has no speech processing consent",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("const APPLE_HEARING_PREFS="),html.indexOf('if(nativeMode){\n el("native-controls")'));
 const {read,save}=new Function(source+";return {read:readAppleHearingPreferences,save:saveAppleHearingPreference}")();
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 assert.deepEqual(read(storage),{consent:false,quiet:true,audio:true});
 save(storage,"consent",true);save(storage,"quiet",false);save(storage,"audio",false);
 assert.deepEqual(read(storage),{consent:true,quiet:false,audio:false});
 save(storage,"consent",false);
 assert.deepEqual(read(storage),{consent:false,quiet:false,audio:false});
 assert.deepEqual(read(null),{consent:false,quiet:true,audio:true});
 assert.equal(save(null,"consent",true),false);
 assert.match(html,/Remember my choice until I turn it off/);
 assert.match(html,/if\(appleSpeechMode&&appleSpeechConsent&&nativeCapability\?\.policy==="apple-system"/);
 assert.match(html,/event.key===APPLE_HEARING_PREFS.consent/);
});

test("V18 live duplex interrupts during reasoning before audio and routes a new final once",async()=>{
 let clock=0,interruptions=0,spoken=[],debug=[],partials=[],done=[];
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>done.push(r))},onInterrupt:()=>interruptions++,onInterim:t=>partials.push(t),onDebug:x=>debug.push(x),now:()=>clock});
 engine.start();const r=AppleSR.instances.at(-1);
 speechResults(r,["Tell me about"]);assert.deepEqual(partials,["Tell me about"]);assert.equal(spoken.length,0);
 speechResults(r,"Tell me about the build");await flush();assert.equal(engine.state,"PROCESSING");
 speechResults(r,"Tell me about the build",["Actually what is"]);clock=120;
 speechResults(r,"Tell me about the build",["Actually what is the time"]);assert.equal(interruptions,1);
 speechResults(r,"Tell me about the build","Actually what is the time");await flush();
 assert.deepEqual(spoken,["Tell me about the build","Actually what is the time"]);
 assert.ok(debug.some(x=>x.interruptedState==="PROCESSING"&&x.bargeConfirmMs===120));
 done[0]();await flush();assert.equal(engine.state,"PROCESSING");done[1]();await flush();engine.stop();
});

test("V20 only commits an exact 95%+ stable acknowledgment in 150ms after explicit speech end",async()=>{
 let clock=0,seq=0,spoken=[],timers=new Map();
 const tick=ms=>{clock+=ms;for(const [id,t] of [...timers])if(t.at<=clock&&timers.delete(id))t.fn()};
 const engine=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>spoken.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++seq,{fn,at:clock+ms});return seq},cancel:id=>timers.delete(id)});
 const start=text=>{engine.start();let r=AppleSR.instances.at(-1);r.onspeechstart();r.onresult({results:[Object.assign([{transcript:text,confidence:.98}],{isFinal:false})]});tick(250);r.onspeechend();return r};
 start("Hey Alfred");tick(149);await flush();assert.deepEqual(spoken,[]);tick(1);await flush();assert.deepEqual(spoken,["Hey Alfred"]);engine.stop();
 const r=start("Hey Alfred set a timer");tick(1000);await flush();assert.equal(spoken.length,1);r.onresult({results:[Object.assign([{transcript:"Hey Alfred set a timer",confidence:.98}],{isFinal:true})]});await flush();assert.equal(spoken.length,2);engine.stop();
});

test("V45.1 startup prefers Apple on iOS but explicit local and hybrid routes win",()=>{
 const select=ctx.AlfredNativeHearing.selectMode;
 const phone={navigator:{userAgent:"iPhone"},webkitSpeechRecognition:SR,localStorage:{getItem:()=>null}};
 assert.equal(select(phone,""),"apple");
 assert.equal(select(phone,"?native=0"),"browser");
 assert.equal(select(phone,"?native=1"),"native");
 assert.equal(select(phone,"?native=1&apple=1"),"apple");
 assert.equal(select(phone,"",true),"browser");
 assert.equal(select({navigator:{userAgent:"iPhone"}},""),"browser");
});

test("V48 Apple transient errors retry twice, discard stale partials, and never retry permission denial",async()=>{

 // harness is noncontinuous; exercise the actual continuous system mode directly.
 let clock=0,n=0,timers=new Map(),replies=[],faults=[];
 const e=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,route:t=>t,respond:t=>replies.push(t),onFault:t=>faults.push(t),now:()=>clock,delay:(fn,ms)=>{timers.set(++n,{fn,ms});return n},cancel:id=>timers.delete(id)});
 const run=()=>{const a=[...timers];for(const [id,t] of a)if(timers.delete(id)){clock+=t.ms;t.fn();}};
 e.start();let r=AppleSR.instances.at(-1);
 r.onerror({error:"network"});r.onend();assert.equal(e.active,true);run();
 assert.notEqual(AppleSR.instances.at(-1),r);
 AppleSR.instances.at(-1).onerror({error:"aborted"});run();
 AppleSR.instances.at(-1).onerror({error:"network"});assert.equal(e.active,false);assert.equal(faults.length,1);assert.deepEqual(replies,[]);
 e.start();AppleSR.instances.at(-1).onerror({error:"not-allowed"});assert.equal(e.active,false);
});

test("V49 restarts Apple capture during thinking and speaking, not after answer completion",async()=>{
 let now=0,seq=0,timers=new Map(),spoken=[],done=[],stops=0,debug=[];
 const tick=ms=>{now+=ms;for(const [id,t] of [...timers])if(t.at<=now&&timers.delete(id))t.fn()};
 const h=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,continuousRecovery:true,immediateListening:true,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>done.push(r))},onInterrupt:()=>stops++,now:()=>now,onDebug:p=>debug.push(p),delay:(fn,ms)=>{timers.set(++seq,{fn,at:now+ms});return seq},cancel:id=>timers.delete(id)});
 h.start();let r=AppleSR.instances.at(-1);r.onaudiostart();
 speechResults(r,"Tell me about the project");await flush();assert.equal(h.state,"PROCESSING");
 r.onend();tick(79);assert.equal(AppleSR.instances.at(-1),r);tick(1);
 const next=AppleSR.instances.at(-1);assert.notEqual(next,r);assert.equal(h.state,"PROCESSING");assert.equal(h.captureReady,false);
 next.onaudiostart();h.markAudio();assert.equal(h.state,"SPEAKING");
 // A mid-playback audioend without onend must also rearm.
 next.onaudioend();tick(180);tick(80);const third=AppleSR.instances.at(-1);assert.notEqual(third,next);assert.equal(h.state,"SPEAKING");
 third.onaudiostart();speechResults(r,"stale callback");speechResults(third,"Actually tell me the time");await flush();assert.equal(stops,1);assert.deepEqual(spoken,["Tell me about the project","Actually tell me the time"]);
 done[0]();await flush();assert.equal(h.state,"PROCESSING");done[1]();await flush();assert.equal(h.state,"LISTENING");
 assert.ok(debug.some(x=>x.overlapRecovery===true));h.stop();
});
test("V49 accepts immediate follow-up after playback, rejects old slots and unconfirmed partial commands",async()=>{
 let now=1000,spoken=[],done=[],timers=new Map(),seq=0;
 const h=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,continuousRecovery:true,route:t=>t,respond:t=>{spoken.push(t);return new Promise(r=>done.push(r))},isEcho:t=>t==="echo",isBargeEcho:t=>t==="echo",now:()=>now,delay:(fn,ms)=>{timers.set(++seq,{fn,at:now+ms});return seq},cancel:id=>timers.delete(id)});
 h.start();let r=AppleSR.instances.at(-1);
 speechResults(r,"First question");await flush();h.markAudio();speechResults(r,"First question",["echo"]);done[0]();await flush();
 speechResults(r,"First question","echo","Second question");await flush();assert.deepEqual(spoken,["First question","Second question"]);
 done[1]();await flush();
 speechResults(r,"First question","echo","Second question",["delete the"]);r.onend();await flush();
 assert.equal(spoken.length,2);h.stop();
});

test("V50 explicit high-confidence barge-in needs two corroborating events over 40ms; echo and weak speech stay gated",async()=>{
 let now=0,stops=0;const done=[],debug=[];
 const h=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,liveDuplex:true,continuousRecovery:true,ultraEndpoint:true,fastBarge:true,route:t=>t,respond:t=>new Promise(r=>done.push(r)),onInterrupt:()=>stops++,isBargeEcho:t=>t.includes("echo"),now:()=>now,onDebug:p=>debug.push(p)});
 h.start();const r=AppleSR.instances.at(-1);
 const event=(text,confidence=.99)=>r.onresult({results:[Object.assign([{transcript:"First question"}],{isFinal:true}),Object.assign([{transcript:text,confidence}],{isFinal:false})]});
 speechResults(r,"First question");await flush();h.markAudio();
 event("Actually echo words");now=40;event("Actually echo words again");assert.equal(stops,0);
 now=100;event("Actually please tell",.9);now=140;event("Actually please tell me",.9);assert.equal(stops,0);
 now=200;event("Wait I need");now=239;event("Wait I need help");assert.equal(stops,0);
 now=240;event("Wait I need help");assert.equal(stops,1);
 assert.ok(debug.some(x=>x.bargeConfirmMs===40));
 h.stop();done.forEach(r=>r());await flush();
});
test("V50 measures browser speech-to-interim and transcript routing without storing transcript",async()=>{
 let now=0,debug=[];
 const h=create({SR:AppleSR,allowSystemRecognition:true,keepMicOpen:true,route:t=>{now+=3;return t},respond:()=>{},now:()=>now,onDebug:x=>debug.push(x)});
 h.start();const r=AppleSR.instances.at(-1);r.onspeechstart();now=65;
 speechResults(r,["Private words"]);now=110;speechResults(r,"Private words");await flush();
 const d=debug.find(x=>x.commitReason);assert.equal(d.speechToInterimMs,65);assert.equal(d.transcriptRouteMs,3);
 assert.ok(debug.every(x=>!JSON.stringify(x).includes("Private words")));h.stop();
});
