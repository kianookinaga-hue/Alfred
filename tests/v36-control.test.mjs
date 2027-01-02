import test from "node:test";
import assert from "node:assert/strict";
import {activeIntent,executeActive,launchReceipt,describeLaunch} from "../active-control.js";
test("production targets are refused before legacy tools",async()=>{
 for(const command of ["Open file explorer on the live Batcomputer","Add a task in production","Edit production journal entry test with text","Complete live BatCalendar task Example"]){
  const i=activeIntent(command);assert.equal(i?.kind,"blocked",command);
  assert.match((await executeActive(i,new Proxy({},{get(){throw Error("No local handler should run")}}))).reply,/Nothing was changed/);
 }
 for(const command of ["How do I complete task test?","Don't complete task test","What if I open notes?"])assert.equal(activeIntent(command),null);
});
test("task exact match, unique target and receipt",async()=>{
 const entries=[{id:"a",kind:"task",title:"Inspect",done:false}];
 const local={list:async()=>entries,setTask:async(id,done)=>({entry:{id,done}})};
 assert.match((await executeActive(activeIntent("Complete task Inspect"),local)).reply,/Marked Inspect complete/);
 entries.push({...entries[0],id:"b"});
 assert.match((await executeActive(activeIntent("Complete task Inspect"),local)).reply,/unique/);
 entries.pop();
 local.setTask=async()=>({entry:{id:"wrong",done:true}});
 assert.match((await executeActive(activeIntent("Complete task Inspect"),local)).reply,/not confirmed/);
});
test("calendar rejects impossible dates and saves exact title",async()=>{
 const local={add:async entry=>({entry:{...entry,id:"test"}})};
 assert.match((await executeActive(activeIntent("Add event called Appointment on 2027-02-30 at 14:30"),local)).reply,/Invalid date/);
 assert.match((await executeActive(activeIntent("Add event called Appointment on 2027-02-28 at 14:30"),local)).reply,/Saved Appointment/);
});
test("journal edit content is literal and errors are not reported as success",async()=>{
 const i=activeIntent("Update journal entry containing morning with New content.");
 assert.deepEqual(i,{kind:"journal-edit",query:"morning",mode:"replace",content:"New content."});
 assert.match((await executeActive(i,{editJournal:async()=>({error:"Ambiguous entry"})})).reply,/Ambiguous/);
});
test("desktop ACK alone never asserts a successful launch",()=>{
 const now=1000000,c={id:"a",app:"files",created:now-1000};
 assert.equal(launchReceipt(c,{updated:now-2000,openApps:["files"]},now).state,"acknowledged-unverified");
 assert.equal(launchReceipt(c,{updated:now-500,openApps:["files"]},now).state,"observed-open");
 assert.equal(launchReceipt(c,{updated:now+100,openApps:["files"]},now).state,"acknowledged-unverified");
 assert.match(describeLaunch({...c,state:"queued"},now),/not yet confirmed/);
 assert.match(describeLaunch({...c,state:"queued"},now+120000),/expired/);
});
