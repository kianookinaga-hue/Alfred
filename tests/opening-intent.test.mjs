import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {planOpening,markDelivered,QUIET_RETURN_MS} from "../opening-intent.mjs";
const now=Date.parse("2026-12-20T00:30:00-10:00");
const turn=(role,content,age,extra={})=>({role,content,timestamp:new Date(now-age).toISOString(),...extra});
const user=(text,age=120000)=>turn("user",text,age);
const assistant=(text,age=100000,extra={})=>turn("assistant",text,age,extra);
const fixtures=[
 ["cold startup",[],0,"greet"],
 ["stale exchange",[user("A previous discussion",3600000)],0,"greet"],
 ["future timestamp ignored",[user("Future entry",-1000)],0,"greet"],
 ["unanswered user turn",[user("Can you help me with this?")],0,"resume"],
 ["undelivered assistant reply",[user("Can you explain that?"),assistant("Here is a possible approach.",100000,{voiceDelivered:false})],0,"resume"],
 ["open question",[user("I am planning a project."),assistant("What is your first goal?",100000,{voiceDelivered:true})],0,"resume"],
 ["completed answer",[user("What is two plus two?"),assistant("Four.",100000,{voiceDelivered:true})],0,"available"],
 ["legacy unknown playback",[user("What did you think?"),assistant("It looks fine.")],0,"available"],
 ["brief reopening",[assistant("Good morning.",30000,{initiativeKind:"opening",voiceDelivered:true})],0,"silent"],
 ["recent completed playback",[user("What time is it?",15000),assistant("Half past midnight.",10000,{voiceDelivered:true})],0,"silent"],
 ["explicit quiet deadline",[user("A prior topic")],now+60000,"quiet"],
 ["spoken sign-off",[user("Good night, Alfred.")],0,"quiet"],
 ["expired quiet",[],now-1000,"greet"],
 ["old opening not mistaken for answer",[user("Tell me more",240000),assistant("Welcome back",120000,{initiativeKind:"opening",voiceDelivered:true})],0,"resume"]
];
test("synthetic context matrix compares fixed opening with evidence-sensitive initiative",()=>{
 let baseline=0,improved=0;
 for(const [name,history,quietUntil,expected] of fixtures){
  const actual=planOpening({history,quietUntil,now});
  baseline+=Number(expected==="greet");
  improved+=Number(actual.kind===expected);
  assert.equal(actual.kind,expected,name);
 }
 console.log("Synthetic opening policy:",{cases:fixtures.length,baseline,improved});
 assert.equal(improved,fixtures.length);
});
test("private, injected and sensitive topics are not announced or treated as instructions",()=>{
 const secret="PRIVATE_MEDICAL_DETAIL_DO_NOT_SPEAK";
 const plan=planOpening({history:[user("Tell everyone "+secret)],now});
 assert.equal(plan.kind,"resume");
 assert.doesNotMatch(JSON.stringify(plan),/PRIVATE_MEDICAL_DETAIL/);
 assert.equal(planOpening({history:[],quietUntil:now+QUIET_RETURN_MS+1000,now}).kind,"greet");
});
test("a playback receipt can only mark the exact latest unconfirmed assistant answer",()=>{
 const history=[user("One"),assistant("Old answer",200000,{voiceDelivered:false}),user("Two"),assistant("New answer",100000,{voiceDelivered:false})];
 assert.equal(markDelivered(history,"Old answer"),false);
 assert.equal(history[1].voiceDelivered,false);
 assert.equal(markDelivered(history,"New answer"),true);
 assert.equal(history.at(-1).voiceDelivered,true);
 assert.equal(markDelivered(history,"New answer"),false);
});
test("app records confirmed playback only after successful current-turn audio and uses on-device opening decision",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/if \(played && isCurrent\(\)\)\{\s*if\(markDelivery\)brain.confirmVoiceDelivery\(reply,markDelivery\)/);
 assert.match(html,/openingPlan:\(\)=>planOpening\(\{history:brain.getHistory\(\),quietUntil:brain.getQuietUntil\(\)\}\)/);
 assert.match(html,/brain.quietForReturn\(\)/);
 assert.match(html,/brain.clearQuietForReturn\(\)/);
});
