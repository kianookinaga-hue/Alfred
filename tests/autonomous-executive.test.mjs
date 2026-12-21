import test from "node:test";
import assert from "node:assert/strict";
import {executiveWindow,parseExecutiveChoice,chooseExecutiveJob,executiveCycle,executiveStatus,summarizeExecutive,executiveStatusIntent} from "../autonomous-executive.js";
const now=Date.parse("2026-12-17T10:00:00-10:00");
function fixture(){
 const data=new Map();let queue=Promise.resolve();
 const store={get:async k=>data.get(k),put:async(k,v)=>data.set(k,v),transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 const rows=[{kind:"task",title:"Private task",date:"2026-12-17",done:false},{kind:"event",title:"Private appointment",date:"2026-12-17",time:"14:00",done:false}];
 const env={MEMORY:{get:async key=>key==="alfred-organizer-v1"?rows:{at:new Date(now).toISOString(),ok:true,checks:[]}}};
 return {store,env,rows};
}
test("executive has bounded Honolulu opportunities throughout 24 hours",()=>{
 const midnight=Date.parse("2026-12-17T00:00:00-10:00");
 const slots=new Set();
 for(let h=0;h<24;h++){const slot=executiveWindow(midnight+h*3600000);assert.equal(slot,"2026-12-17:"+Math.floor(h/2));slots.add(slot);}
 assert.equal(slots.size,12);
 assert.equal(executiveWindow(midnight+24*3600000),"2026-12-18:0");
 assert.equal(executiveWindow(NaN),null);
});
test("AI can choose only permitted read-only jobs or silence",async()=>{
 for(const job of ["daily-plan","task-review","system-review","idle"])assert.equal(parseExecutiveChoice(JSON.stringify({job})),job);
 assert.equal(parseExecutiveChoice('{"job":"send-email"}'),null);assert.equal(parseExecutiveChoice("invalid"),null);
 assert.equal(await chooseExecutiveJob({}, {pendingDueTasks:1},async(_e,_m,o)=>{assert.equal(o.privateWriting,true);assert.equal(o.stream,false);return {response:'{"job":"task-review"}'}}),"task-review");
 assert.equal(await chooseExecutiveJob({}, {},async()=>{throw Error("offline")}),null);
});
test("real executive work persists once per slot and never sends private titles to inference",async()=>{
 const {store,env,rows}=fixture();let calls=0;const choose=async(_env,ctx)=>{calls++;assert.equal(ctx.pendingDueTasks,1);assert.equal(ctx.appointments,1);assert.ok(!JSON.stringify(ctx).includes("Private"));return "daily-plan"};
 const sec=async()=>({revokedBefore:2});
 await Promise.all([executiveCycle(env,store,now,2,choose,sec,()=>now),executiveCycle(env,store,now,2,choose,sec,()=>now)]);
 const state=await executiveStatus(store);assert.equal(calls,1);assert.equal(state.cycles,1);assert.equal(state.activity[0].outcome,"completed");assert.equal(state.lastResult.result.tasks[0].title,"Private task");assert.equal(state.lastResult.result.appointments[0].title,"Private appointment");assert.equal(rows[0].done,false);
 assert.match(summarizeExecutive(state),/Private task/);assert.equal(executiveStatusIntent("Alfred, what have you been doing?"),true);
});
test("idle, provider failure, invalid action, and lockdown never invent completion",async()=>{
 const {store,env}=fixture();const sec=async()=>({revokedBefore:0});
 await executiveCycle(env,store,now,0,async()=>"idle",sec,()=>now);assert.equal((await executiveStatus(store)).activity[0].outcome,"idle");
 const later=now+7200000;await executiveCycle(env,store,later,0,async()=>"delete-files",sec,()=>later);assert.equal((await executiveStatus(store)).activity[0].outcome,"model-unavailable");assert.equal((await executiveStatus(store)).lastResult,null);
 const next=later+7200000;await executiveCycle(env,store,next,0,async()=>"system-review",async()=>({locked:true}),()=>next);assert.equal((await executiveStatus(store)).cycles,2);
});
