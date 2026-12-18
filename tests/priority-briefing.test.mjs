import test from "node:test";
import assert from "node:assert/strict";
import {buildPriorityBrief,describePriorityBrief,priorityBriefIntent,priorityBriefDecision} from "../priority-briefing.js";
import {extendedDecision} from "../executive-core.js";
const now=Date.parse("2026-12-17T09:00:00-10:00");
const d="2026-12-17";
const row=(kind,title,date=d,time="",done=false)=>({kind,title,date,time,done});
const build=(rows,engineering)=>buildPriorityBrief({rows,engineering,now});
test("natural focused queries route but unrelated and explicit mutations do not",()=>{
 for(const q of ["Hey Alfred, what should I focus on right now?","What's most important today?","What needs my attention today?","Give me a priority briefing"])assert.equal(priorityBriefIntent(q),true,q);
 for(const q of ["Delete my tasks","Write a note: what should I focus on today?","What should I do with this car?","Plan my day"])assert.equal(priorityBriefIntent(q),false,q);
});
test("imminent appointment precedes overdue task with evidence",()=>{
 const b=build([row("task","Submit form","2026-12-16"),row("event","Meeting",d,"09:30")]);
 assert.deepEqual(b.priorities.map(p=>p.type),["appointment","task"]);
 assert.equal(b.priorities[0].source,"saved calendar");
 assert.match(describePriorityBrief(b),/prepare for Meeting at 9:30 AM/);
});
test("same time calendar conflict outranks an individual appointment and task",()=>{
 const b=build([row("event","One",d,"09:30"),row("schedule","Two",d,"09:30"),row("event","Three",d,"09:15"),row("task","Due")]);
 assert.equal(b.priorities[0].type,"calendar-conflict");
 assert.match(describePriorityBrief(b),/share a recorded start time/);
});
test("expired appointment and completed work are not immediate priorities",()=>{
 const b=build([row("event","Old",d,"08:55"),row("task","Done",d,"",true),row("task","Later","2026-12-18")]);
 assert.equal(b.priorities.length,0);assert.equal(b.futureTasks,1);
 assert.match(describePriorityBrief(b),/no immediate dated priorities/);
});
test("due timed tasks compare and distinguish overdue deadlines",()=>{
 const b=build([row("task","Later",d,"10:00"),row("task","Earlier",d,"08:00")]);
 assert.equal(b.priorities[0].title,"Earlier");
 assert.equal(b.priorities[0].reason,"recorded deadline has passed");
});
test("undated tasks and untimed appointments do not imply a free schedule",()=>{
 const b=build([row("event","Untimed"),row("task","Undated","")]);
 assert.equal(b.untimedToday,1);assert.equal(b.undatedTasks,1);
 assert.match(describePriorityBrief(b),/check them before assuming you're free/);
});
test("invalid dates are not treated as real appointments or deadlines",()=>{
 const b=build([row("event","Invalid","2026-02-31","09:30"),row("task","Wrong","2026-02-31")]);
 assert.equal(b.priorities.length,0);assert.equal(b.incompleteRecords,2);
});
test("stale and future diagnostic claims remain unverified",()=>{
 for(const at of [now-3600000,now+1])assert.equal(build([],{at:new Date(at).toISOString(),ok:false}).diagnostic,"unverified");
});
test("fresh failure is a review item but unknown organizer is not falsely empty",()=>{
 const e={at:new Date(now-5000).toISOString(),ok:false};
 assert.equal(build([],e).priorities[0].type,"diagnostic");
 const b=build(undefined,e);
 assert.match(describePriorityBrief(b),/could not read your saved organizer/);
 assert.match(describePriorityBrief(b),/failed system check|reported a failure/);
});
test("diagnostic failure does not drown out known time commitments",()=>{
 const b=build([row("event","Meet",d,"09:10"),row("task","Due")],{at:new Date(now).toISOString(),ok:false});
 assert.deepEqual(b.priorities.map(x=>x.type),["appointment","task","diagnostic"]);
});
test("read-only route integrated with existing executive decision; no writes or network",async()=>{
 const reads=[];
 const env={MEMORY:{async get(k){reads.push(k);if(k==="alfred-organizer-v1")return [row("task","Recorded work")];throw Error("unavailable");},async put(){throw Error("Unexpected write")},async delete(){throw Error("Unexpected delete")}}};
 const reply=await extendedDecision("What should I focus on today?",env,new Date(now));
 assert.match(reply,/Recorded work/);assert.match(reply,/no fresh verified/);assert.match(reply,/have not changed anything/);
 assert.deepEqual(reads.sort(),["alfred-organizer-v1","engineering:last-report"]);
});
test("failure of organizer read does not masquerade as an empty organizer",async()=>{
 const reply=await priorityBriefDecision("What needs my attention right now?",{MEMORY:{get:async()=>{throw Error("offline")}}},now);
 assert.match(reply,/could not read/);assert.doesNotMatch(reply,/found no immediate/);
});
test("irrelevant query returns null and reads nothing",async()=>{
 assert.equal(await priorityBriefDecision("Tell me a joke",{MEMORY:{get(){throw Error("must not read")}}},now),null);
});
