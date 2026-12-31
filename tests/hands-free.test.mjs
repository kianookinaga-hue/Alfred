import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const ctx=vm.createContext({Promise,Date});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),ctx);
function setup(options={}){
 let visible=true,online=true,key=true,time=1000,starts=[],stops=0,saves=[],states=[];
 const controller=ctx.createHandsFreeSession({
  visible:()=>visible,online:()=>online,hasCredential:()=>key,now:()=>time,
  start:({gesture})=>{starts.push(gesture);return true;},stop:()=>{stops++;},
  savePreference:v=>saves.push(v),onState:s=>states.push(s.phase),...options
 });
 return {controller,starts,saves,states,stops:()=>stops,visible:v=>{visible=v},online:v=>{online=v},key:v=>{key=v},time:v=>{time=v}};
}
test("foreground hands-free starts automatically, stops hidden, and resumes without a tap",async()=>{
 const f=setup(),c=f.controller;
 assert.equal(await c.refresh(),true);assert.equal(c.state().phase,"active");
 f.visible(false);c.suspend();assert.equal(c.state().phase,"standby");assert.equal(f.stops(),1);
 f.visible(true);assert.equal(await c.refresh(),true);assert.deepEqual(f.starts,[false,false]);
 f.online(false);await c.refresh();assert.equal(c.state().phase,"standby");
 f.online(true);await c.refresh();assert.equal(c.state().phase,"active");assert.deepEqual(f.starts,[false,false,false]);
});
test("owner mute persists across visibility, network return and reload; re-enable is a gesture",async()=>{
 const f=setup(),c=f.controller;await c.refresh();await c.toggle();assert.equal(c.state().phase,"off");assert.deepEqual(f.saves,[false]);
 f.visible(false);c.suspend();f.visible(true);await c.refresh();assert.deepEqual(f.starts,[false]);
 const g=setup({enabled:false});await g.controller.refresh();assert.equal(g.starts.length,0);
 await c.toggle();assert.equal(c.state().phase,"active");assert.deepEqual(f.saves,[false,true]);assert.deepEqual(f.starts,[false,true]);
 c.lock();await c.refresh();assert.equal(c.state().phase,"off");assert.deepEqual(f.starts,[false,true]);
});
test("no stored access key means no automatic prompt; first normal screen interaction activates",async()=>{
 const f=setup();f.key(false);await f.controller.refresh();assert.equal(f.controller.state().phase,"activation");assert.equal(f.starts.length,0);
 await f.controller.activate();assert.equal(f.controller.state().phase,"active");assert.deepEqual(f.starts,[true]);
});
test("browser activation failure recovers once by gesture while a denied permission never re-prompts on foreground",async()=>{
 let attempts=0;
 const f=setup({start:({gesture})=>{attempts++;if(!gesture){const e=Error("activation");e.name="AudioActivationRequired";throw e;}return true;}});
 await f.controller.refresh();assert.equal(f.controller.state().phase,"activation");
 f.visible(false);f.controller.suspend();f.visible(true);await f.controller.refresh();assert.equal(attempts,1);
 await f.controller.activate();assert.equal(f.controller.state().phase,"active");assert.equal(attempts,2);
 let denied=0;const g=setup({start:()=>{denied++;const e=Error("declined");e.name="NotAllowedError";throw e;}});
 await g.controller.refresh();assert.equal(g.controller.state().phase,"blocked");
 g.visible(false);g.controller.suspend();g.visible(true);await g.controller.refresh();assert.equal(denied,1);assert.equal(g.controller.state().phase,"blocked");
});
test("stale microphone startup cannot reactivate after owner mute or lock",async()=>{
 let finish;const f=setup({start:()=>new Promise(r=>{finish=r})});
 const pending=f.controller.refresh();assert.equal(f.controller.state().phase,"starting");await f.controller.toggle();finish(true);await pending;
 assert.equal(f.controller.state().phase,"off");assert.equal(f.stops(),1);
 const g=setup({start:()=>new Promise(r=>{finish=r})});const p=g.controller.refresh();g.controller.lock();finish(true);await p;assert.equal(g.controller.state().phase,"off");
});
test("device interruption reconnects once without a button and then fails safely",async()=>{
 const f=setup(),c=f.controller;await c.refresh();await c.interruption();assert.equal(c.state().phase,"active");assert.deepEqual(f.starts,[false,false]);
 await c.interruption();assert.equal(c.state().phase,"blocked");assert.equal(f.starts.length,2);
});
test("direct requests and natural questions do not require a wake name, even after silence",()=>{
 for(const line of ["Could you check my calendar?","What time is it?","What's on my calendar?","Tell me something interesting.","How are you?","Alfred, how are you?","I need your help","read my notes"]){
  assert.equal(ctx.classifyAlfredAddress(line).action,"direct",line);
 }
 for(const line of ["the weather was nice", "someone is talking", "yeah", "Hey Mom, can you take this?","Hey Siri, what time is it?","Hey Kyan can you help me?", "Kyan, can you help me?", "Hey guys, let's go", "I told Alfred about it"]){
  assert.equal(ctx.classifyAlfredAddress(line).action,"ignore",line);
 }
});
test("open conversational context accepts personal statements and genuine answers but explicit asides quiet Alfred",()=>{
 let now=1000;const a=ctx.createConversationAttention({clock:()=>now,windowMs:90000});
 a.spoke("Good morning, sir. How are you getting on?");
 assert.equal(a.hear("I had a difficult day.").action,"direct");
 a.spoke("Would you like to talk about it?");
 assert.equal(a.hear("yes").action,"direct");
 assert.equal(a.hear("Kyan, could you help me?").action,"ignore");
 assert.equal(a.hear("I'm talking to someone.").action,"aside");assert.equal(a.aside,true);
 assert.equal(a.hear("Can you pass me that?").action,"ignore");
 assert.equal(a.hear("I'm back.").action,"resume");assert.equal(a.aside,false);
 now+=91000;
 assert.equal(a.hear("I told him the story").action,"ignore");
 assert.equal(a.hear("What is on my calendar today?").action,"direct");
});
test("holding and echo guards remain, clearly directed requests can interrupt a reply",()=>{
 assert.equal(ctx.classifyAlfredAddress("Hold on Alfred",{protectedPlayback:true}).action,"direct");
 assert.equal(ctx.classifyAlfredAddress("Continue Alfred",{holding:true}).action,"direct");
 assert.equal(ctx.classifyAlfredTurn("Could you read my notes?",{protectedPlayback:true,directedCue:true}).action,"submit");
 assert.equal(ctx.classifyAlfredTurn("Could you read my notes?",{protectedPlayback:true,directedCue:true,spoken:["Could you read my notes?"]}).action,"ignore");
});

test("the owner can start a normal conversation immediately on opening, before the greeting",()=>{
 let now=1000;const a=ctx.createConversationAttention({clock:()=>now});
 a.opened();assert.equal(a.hear("I had a difficult day.").action,"direct");
 assert.equal(a.hear("Kyan, can you help me?").action,"ignore");
 assert.equal(a.aside,true);
 assert.equal(a.hear("Could you check my calendar?").action,"direct");
 assert.equal(a.aside,false);
 now+=91000;assert.equal(a.hear("someone is talking").action,"ignore");
});

test("another addressee quiets initiative briefly, and a clear request reopens conversation without a wake phrase",()=>{
 let now=1000;const a=ctx.createConversationAttention({clock:()=>now});a.opened();
 assert.equal(a.hear("Hey Mom, could you help me?").action,"ignore");assert.equal(a.aside,true);
 assert.equal(a.hear("I went to the store").action,"ignore");
 assert.equal(a.hear("Can you check my schedule?").action,"direct");assert.equal(a.aside,false);
 a.hear("Hey Kyan, can you listen?");now+=15001;assert.equal(a.aside,false);
});

test("actual index wiring auto-starts microphone, suspends it and restores it after return; mute stays off",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const begin=html.indexOf('const HANDS_FREE_PREF="alfred-hands-free-v1";'),end=html.indexOf("const rows=document.querySelectorAll",begin);
 assert.ok(begin>=0&&end>begin);
 const callbacks={},winCallbacks={},storage=new Map([["alfred-key","synthetic-test-key"]]),els=new Map(),notices=[];
 const doc={hidden:false,addEventListener:(name,fn)=>callbacks[name]=fn};
 const navigator={onLine:true};
 const c=vm.createContext({Promise,Date,performance,document:doc,navigator,window:{addEventListener:(name,fn)=>winCallbacks[name]=fn},
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  active:false,session:0,turn:0,playbackGuard:ctx.createPlaybackGuard(),conversationAttention:ctx.createConversationAttention(),voiceFocusMode:false,holding:false,heldSpeech:"",latestSpeech:"",lastTranscript:"",lastPlaybackFrame:0,
  transcriptionAbort:null,processing:false,captureAfter:0,captureContext:null,speechCoreMode:false,
  getAccessKey:()=>storage.get("alfred-key"),warmVoice:()=>{},setVoiceAudioSession:()=>{},stopBarge:()=>{},cancelClone:()=>{},
  startBarge:async()=>true,notice:t=>notices.push(t),el:id=>{if(!els.has(id))els.set(id,{textContent:"",attrs:{},classList:{remove:()=>{}},setAttribute(k,v){this.attrs[k]=v}});return els.get(id);}
 });
 vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),c);
 vm.runInContext(await readFile(new URL("../release-voice-lab.js",import.meta.url),"utf8"),c);
 vm.runInContext(html.slice(begin,end),c);
 const flush=()=>new Promise(r=>setImmediate(r)),state=()=>vm.runInContext("voiceSession.state().phase",c);
 await flush();assert.equal(state(),"active");assert.equal(c.active,true);assert.match(els.get("voice-session-label").textContent,/Hands-free/);
 vm.runInContext('releaseVoiceLab.start("synthetic device"); releaseVoiceLab.begin("Hey Alfred");',c);
 doc.hidden=true;callbacks.visibilitychange();assert.equal(c.active,false);assert.equal(state(),"standby");
 assert.equal(vm.runInContext("releaseVoiceLab.active",c),false);
 assert.equal(vm.runInContext("releaseVoiceLab.snapshot().latestHeard",c),"");
 doc.hidden=false;callbacks.visibilitychange();await flush();assert.equal(state(),"active");
 els.get("mic").onclick();await flush();assert.equal(state(),"off");assert.equal(storage.get("alfred-hands-free-v1"),"off");
 winCallbacks.pageshow();winCallbacks.online();await flush();assert.equal(state(),"off");assert.equal(c.active,false);
});
