import test from "node:test";
import assert from "node:assert/strict";
import {createVoiceInitiative} from "../voice-initiative.mjs";
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(options={}){
 let t=100000,serial=0,ready=true,data={events:[],desktopState:"stale"};
 const timers=new Map(),spoken=[],decisions=[],saved=[];
 const engine=createVoiceInitiative({
  now:()=>t,setTimer:(fn,ms)=>{const id=++serial;timers.set(id,{fn,at:t+ms});return id;},clearTimer:id=>timers.delete(id),
  ready:()=>ready,greet:()=>"Good afternoon, sir. What's on your mind?",
  speak:async text=>{spoken.push(text);return true;},readEvents:async()=>data,
  decideFollowup:async(history,signal)=>{decisions.push({history,signal});return null;},saveSeen:x=>saved.push(x),
  pollMs:20000,quietMs:12000,...options
 });
 async function advance(ms){
  const end=t+ms;
  for(let loops=0;loops<500;loops++){
   await tick();
   const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
   if(!next||next[1].at>end){t=end;await tick();return;}
   t=next[1].at;timers.delete(next[0]);next[1].fn();
  }
  throw Error("Timer loop");
 }
 return {engine,spoken,decisions,saved,advance,timers,clock:()=>t,setData:x=>{data=x;},setReady:x=>{ready=x;}};
}
const history=[{role:"user",content:"I'm planning a project"},{role:"assistant",content:"A sketch could help."}];
test("Alfred initiates on ready without a user prompt and does not keep greeting on polls",async()=>{
 const f=fixture();f.engine.start();await f.advance(500);assert.deepEqual(f.spoken,["Good afternoon, sir. What's on your mind?"]);await f.advance(90000);assert.equal(f.spoken.length,1);assert.equal(f.decisions.length,0);f.engine.stop();assert.equal(f.timers.size,0);
});
test("real new awareness is spoken once, but never while the owner is busy",async()=>{
 const f=fixture();f.engine.start();await f.advance(500);
 f.setReady(false);const event={id:"appointment:123",text:"An appointment is coming up, sir.",expiresAt:f.clock()+100000};
 f.setData({events:[event],desktopState:"stale"});await f.advance(20000);
 assert.equal(f.spoken.length,1);f.setReady(true);await f.advance(500);
 assert.equal(f.spoken.at(-1),event.text);await f.advance(40000);assert.equal(f.spoken.length,2);assert.equal(f.saved.at(-1)[0][0],event.id);f.engine.stop();
});
test("an already announced event is not repeated on restart",async()=>{
 const event={id:"tasks:today",text:"You have due tasks, sir.",expiresAt:999999};
 const f=fixture({loadSeen:()=>[[event.id,99999]]});
 f.setData({events:[event]});f.engine.start();await f.advance(500);await f.advance(30000);
 assert.equal(f.spoken.length,1);assert.doesNotMatch(f.spoken[0],/due tasks/);f.engine.stop();
});
test("one natural idle decision follows an actual exchange, not a repeating speech schedule",async()=>{
 const f=fixture();f.engine.start();await f.advance(500);f.engine.replied(history);
 await f.advance(11999);assert.equal(f.decisions.length,0);await f.advance(2);assert.equal(f.decisions.length,1);
 await f.advance(120000);assert.equal(f.decisions.length,1);assert.equal(f.spoken.length,1);f.engine.stop();
});
test("acoustic activity, accepted turns and stopping cancel delayed unsolicited speech",async()=>{
 let resolve,signal;const f=fixture({decideFollowup:(_h,s)=>{signal=s;return new Promise(r=>resolve=r);}});
 f.engine.start();await f.advance(500);f.engine.replied(history);await f.advance(12001);
 assert.ok(signal);f.engine.sound();assert.equal(signal.aborted,true);
 resolve("Would you like help planning it?");await f.advance(3000);assert.equal(f.spoken.length,1);
 f.engine.stop();await f.advance(90000);assert.equal(f.spoken.length,1);assert.equal(f.timers.size,0);
});
test("owner who begins talking before the greeting is never interrupted",async()=>{
 const f=fixture();f.engine.start();f.engine.activity();await f.advance(500);assert.equal(f.spoken.length,0);f.engine.stop();
});
test("a real changed desktop heartbeat is announced, initial offline state is not",async()=>{
 const f=fixture();f.engine.start();await f.advance(500);assert.equal(f.spoken.length,1);
 f.setData({events:[],desktopState:"connected"});await f.advance(20000);
 assert.match(f.spoken[1],/synchronized again/);
 await f.advance(20000);assert.equal(f.spoken.length,2);f.engine.stop();
});

test("an interrupted meaningful event is not marked heard and has one bounded retry",async()=>{
 let calls=0;const heard=[],f=fixture({speak:async(text,source)=>{heard.push({text,source});calls++;return calls!==2;}});
 f.engine.start();await f.advance(500);assert.equal(calls,1);
 const event={id:"runtime:qa",text:"I've completed a public reference lookup.",expiresAt:f.clock()+120000};
 f.setData({events:[event],desktopState:"stale"});await f.advance(20000);
 assert.equal(calls,2);assert.equal(f.saved.length,0,"interrupted playback must not be remembered as delivered");
 await f.advance(9000);assert.equal(calls,3);assert.equal(heard[2].source,event.id);assert.equal(f.saved.at(-1)[0][0],event.id);
 await f.advance(60000);assert.equal(calls,3);f.engine.stop();
});
test("continued voice provider failure does not create an endless unsolicited retry loop",async()=>{
 let eventAttempts=0;const f=fixture({speak:async(_text,source)=>{if(source){eventAttempts++;return false;}return true;}});
 f.engine.start();await f.advance(500);
 const event={id:"diagnostic:qa",text:"A verified system check needs attention.",expiresAt:f.clock()+120000};
 f.setData({events:[event],desktopState:"stale"});await f.advance(120000);
 assert.equal(eventAttempts,2);assert.equal(f.saved.length,0);f.engine.stop();
});
test("a failed initial greeting has a single retry when quiet; accepted owner activity cancels it",async()=>{
 let calls=0;const f=fixture({speak:async()=>++calls>1});
 f.engine.start();await f.advance(500);assert.equal(calls,1);
 await f.advance(8500);assert.equal(calls,2);await f.advance(60000);assert.equal(calls,2);f.engine.stop();
 let second=0;const g=fixture({speak:async()=>{second++;return false;}});
 g.engine.start();await g.advance(500);g.engine.activity();await g.advance(30000);assert.equal(second,1);g.engine.stop();
});
test('quiet conversation skips greetings, desktop chatter and follow-ups but delivers appointments',async()=>{
 const f=fixture({social:false})
 f.engine.start()
 await f.advance(2000)
 f.engine.replied(history)
 f.setData({desktopState:'connected',events:[{id:'thread:old',text:'Resume?',expiresAt:200000}]})
 await f.advance(30000)
 assert.deepEqual(f.spoken,[])
 assert.deepEqual(f.decisions,[])
 f.setData({events:[{id:'appointment:1',text:'Appointment due',expiresAt:200000}]})
 f.engine.refresh()
 await f.advance(1000)
 assert.deepEqual(f.spoken,['Appointment due'])
 f.engine.stop()
})

test("V18 real event hints trigger an immediate bounded read, with cleanup and coalescing",async()=>{
 let notify,stopped=0,reads=0;
 const f=fixture({subscribe(cb){notify=cb;return()=>stopped++},readEvents:async()=>{reads++;return {events:[]}}});
 f.engine.start();await f.advance(500);assert.equal(reads,1);
 notify();notify();await f.advance(499);assert.equal(reads,1);
 await f.advance(1);assert.equal(reads,2);notify();notify();await f.advance(1000);assert.equal(reads,3);
 f.engine.stop();assert.equal(stopped,1);notify();await f.advance(30000);assert.equal(reads,3);
});
