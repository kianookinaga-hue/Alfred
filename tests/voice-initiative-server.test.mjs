import test from "node:test";
import assert from "node:assert/strict";
import {buildVoiceAwareness,readVoiceAwareness,eligibleVoiceHistory,parseVoiceFollowup,decideVoiceFollowup} from "../voice-initiative.js";
const now=Date.parse("2026-12-18T13:00:00-10:00");
const history=[{role:"user",content:"I am planning my project."},{role:"assistant",content:"It may help to start with a sketch."}];
test("initiative exposes only real, fresh events and never private organizer titles",()=>{
 const rows=[{kind:"event",done:false,title:"Private appointment",date:"2026-12-18",time:"13:30"},{kind:"task",title:"Private task",done:false,date:"2026-12-18"}];
 const data={rows,engineering:{at:new Date(now-1000).toISOString(),ok:false},desktop:{updated:now-1000},awareness:{recordedAt:now-500,activity:{lastExecutiveAt:now-6000,lastCompletedJob:"task-review",lastExecutiveOutcome:"completed"}}};
 const one=buildVoiceAwareness(data,now),two=buildVoiceAwareness(data,now+20000);
 assert.equal(one.desktopState,"connected");assert.equal(one.events.length,4);
 assert.deepEqual(one.events.map(x=>x.id),two.events.map(x=>x.id));
 assert.doesNotMatch(JSON.stringify(one),/Private/);
 assert.match(one.events.find(x=>x.id.startsWith("appointment:")).text,/1:30 PM/);
 const old=buildVoiceAwareness({...data,rows:[]},now+2*3600000);
 assert.equal(old.events.length,0);assert.equal(old.desktopState,"stale");
});
test("failed or absent sources stay quiet",async()=>{
 assert.deepEqual(await readVoiceAwareness({MEMORY:{get:async()=>{throw Error("offline")}}},now),{events:[],desktopState:null});
 assert.deepEqual(buildVoiceAwareness({},now),{events:[],desktopState:null});
});
test("followup is one optional read-only question, not a fabricated report or tool action",async()=>{
 assert.equal(parseVoiceFollowup('{"speak":false}'),null);
 assert.equal(parseVoiceFollowup('{"speak":true,"text":"I have just reviewed your private records."}'),null);
 assert.equal(parseVoiceFollowup('{"speak":true,"text":"What would you like to draw first?"}'),"What would you like to draw first?");
 assert.equal(eligibleVoiceHistory([{role:"user",content:"Please stay quiet."},history[1]]),null);
 assert.equal(eligibleVoiceHistory([history[1]]),null);
 let called=0;
 const result=await decideVoiceFollowup({},history,async(_env,_model,opts)=>{called++;assert.equal(opts.privateWriting,true);assert.equal(opts.stream,false);assert.equal(opts.tools,undefined);return {response:'{"speak":true,"text":"What would help you get started?"}'};});
 assert.equal(result,"What would help you get started?");assert.equal(called,1);
 assert.equal(await decideVoiceFollowup({},[],()=>{throw Error("must not infer")}),null);
 assert.equal(await decideVoiceFollowup({},history,async()=>{throw Error("provider down")}),null);
});

test("V13 proactive dialogue leaves closed exchanges and unanswered questions alone",async()=>{
 for(const content of ["Thanks.","Alfred, that's all.","I’m busy","Good night"]){
  assert.equal(eligibleVoiceHistory([{role:"user",content},history[1]]),null);
 }
 assert.equal(eligibleVoiceHistory([history[0],{role:"assistant",content:"What should we try first?"}]),null);
 assert.equal(parseVoiceFollowup('{"speak":true,"text":"Master Kiano, how did your project go?"}'),null);
 assert.equal(parseVoiceFollowup('{"speak":true,"text":"How did the project go, Master?"}'),null);
 assert.equal(parseVoiceFollowup('{"speak":true,"text":"How did the project go, sir?"}'),"How did the project go, sir?");
 await decideVoiceFollowup({},history,async(_env,_model,opts)=>{
  assert.match(opts.messages[0].content,/fatherly warmth/);
  assert.match(opts.messages[0].content,/only sir, never Master/);
  return {response:'{"speak":false}'};
 });
});
