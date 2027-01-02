import test from "node:test";
import assert from "node:assert/strict";
import {taskPlanIntent,taskPlanOperation,executePlanStep} from "../task-execution.mjs";
const store=()=>{let value,queue=Promise.resolve();const s={get:async()=>structuredClone(value),put:async(_,v)=>{value=structuredClone(v)},transaction:fn=>{const p=queue.then(()=>fn(s));queue=p.catch(()=>{});return p;}};return s;};
const id=r=>r.match(/Plan ([a-f0-9]{12})/)[1];
test("V47 planning expands bounded goals and rejects arbitrary commands and automatic writes",()=>{
 assert.deepEqual(taskPlanIntent("do task: review my day").steps,[{kind:"calendar"},{kind:"local"}]);
 for(const q of ["do task: add test journal entry: hello","plan task: delete production files","plan task: check batcomputer status; send messages"])
 assert.equal(taskPlanIntent(q).op,"invalid");
 assert.equal(taskPlanIntent("how do I plan a task?"),null);
});
test("plan persists, authorized execution runs once, repeated and concurrent execution do not duplicate",async()=>{
 const s=store();let count=0;
 const run=(q,epoch=0)=>taskPlanOperation(s,epoch,taskPlanIntent(q),{authorized:async()=>true,execute:async()=>{count++;return "verified"}});
 const key=id(await run("plan task: review my day"));assert.equal(count,0);
 assert.match(await run("list task plans"),new RegExp(key));
 const result=await Promise.all([run("execute plan "+key),run("execute plan "+key)]);
 assert.ok(result.some(x=>/completed/.test(x)));assert.equal(count,2);
 assert.match(await run("execute plan "+key),/completed/);assert.equal(count,2);
 assert.match(await run("list task plans",1),/No saved/);
});
test("failed read can resume once without replaying completed steps; uncertain write cannot retry",async()=>{
 const s=store();let count=0;
 const run=(q)=>taskPlanOperation(s,0,taskPlanIntent(q),{authorized:async()=>true,execute:async row=>{count++;return row.kind==="journal"?null:count===2?null:"verified"}});
 const key=id(await run("plan task: review my day"));
 assert.match(await run("execute plan "+key),/paused/);
 assert.match(await run("resume plan "+key),/completed/);assert.equal(count,3);
 const write=id(await run("plan task: add test journal entry: never duplicate"));
 assert.match(await run("execute plan "+write),/uncertain/);
 assert.match(await run("resume plan "+write),/uncertain/);assert.equal(count,4);
});
test("no tool executes after authorization revocation; production is never dispatched",async()=>{
 const s=store();let count=0,allowed=true;
 const run=q=>taskPlanOperation(s,0,taskPlanIntent(q),{authorized:async()=>allowed,execute:async()=>{count++;return "verified"}});
 const key=id(await run("plan task: review my day"));allowed=false;
 assert.match(await run("execute plan "+key),/revoked/);assert.equal(count,0);
 assert.equal(await executePlanStep({MEMORY:{get(){throw Error("unsafe")}}},{kind:"local"}),null);
});

test("V47.1 accepts natural speech and dictation without weakening write authorization",()=>{
 assert.equal(taskPlanIntent("What tasks do you have?").op,"list");
 assert.equal(taskPlanIntent("Alfred, what are your tasks?").op,"list");
 assert.deepEqual(taskPlanIntent("Alfred, can you review my day?").steps,[{kind:"calendar"},{kind:"local"}]);
 assert.deepEqual(taskPlanIntent("Do task review my day").steps,[{kind:"calendar"},{kind:"local"}]);
 assert.equal(taskPlanIntent("do task add test journal entry: no").op,"invalid");
 assert.equal(taskPlanIntent("don't review my day"),null);
 assert.equal(taskPlanIntent("how do I review my day"),null);
});

test("V48 auto read recovery is persisted, delayed, bounded and never retries a write",async()=>{
 const {recoverReadOnlyPlan,recentRecovery}=await import("../task-execution.mjs");
 const s=store();let now=1000,calls=[],allow=true;
 const options={clock:()=>now,authorized:async()=>allow,execute:async row=>{calls.push(row.kind);return calls.length===2?null:"verified"}};
 const run=q=>taskPlanOperation(s,0,taskPlanIntent(q),options);
 const result=await run("do task: review my day");assert.match(result,/paused/);assert.deepEqual(calls,["calendar","local"]);
 assert.equal(await recoverReadOnlyPlan(s,0,options),null);
 now+=300000;allow=false;assert.equal(await recoverReadOnlyPlan(s,0,options),null);allow=true;
 const results=await Promise.all([recoverReadOnlyPlan(s,0,options),recoverReadOnlyPlan(s,0,options)]);
 assert.equal(results.filter(Boolean).length,1);assert.match(results.find(Boolean),/completed/);assert.deepEqual(calls,["calendar","local","local"]);
 assert.equal((await recentRecovery(s,0,now)).id,id(result));assert.equal(await recentRecovery(s,1,now),null);
 assert.equal(await recoverReadOnlyPlan(s,0,options),null);
});
