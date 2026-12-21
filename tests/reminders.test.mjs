import test from "node:test";
import assert from "node:assert/strict";
import {parseReminder,change,dispatch,QUEUE} from "../reminders.js";
import {PushCenter} from "../notifications.js";
const now=Date.parse("2026-06-09T23:59:00-10:00");
function fixture(){
 const data=new Map();
 const store={get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),
  list:async()=>new Map([["sub:1",{app:"alfred",epoch:1}]]),
  transaction:fn=>fn(store),setAlarm:t=>data.set("alarm",t),deleteAlarm:()=>data.delete("alarm")};
 return {store,data,run:s=>change(store,parseReminder(s,now),1)};
}
test("Hawaii rollover, date validation and spoken numbers",()=>{
 for(const s of ["tomorrow at nine AM","on 2026-06-10 at 09:00","at 9 a.m."]){
  assert.equal(parseReminder("Hey Alfred, remind me "+s+" to check in",now).at,now+541*60000);
 }
 for(const s of ["today at 9 am","on 2026-02-30 at noon","at 27:00","every two seconds","at 7"])
  assert.ok(parseReminder("remind me "+s+" to check in",now).error,s);
 assert.equal(parseReminder("remind me to wash the car",now),null);
 assert.equal(parseReminder("notify me now to leave",now).at,now);
 assert.equal(parseReminder("remind me to call in ten minutes",now).title,"call");
});
test("schedule, read back, move and cancel with durable alarm",async()=>{
 const {run,data}=fixture();
 await run("remind me in two minutes to call");
 assert.equal(data.get("alarm"),now+120000);
 assert.match(await run("list my reminders"),/call/);
 await run("move reminder one to tomorrow at noon");
 assert.equal(data.get("alarm"),now+721*60000);
 await run("cancel reminder 1");
 assert.equal(data.has("alarm"),false);
});
test("retry interrupted delivery, skip missed intervals and prevent duplicate alarms",async()=>{
 const {run,data,store}=fixture();
 await run("remind me every ten minutes to stretch");
 let calls=0;
 await dispatch(store,now+600000,async()=>{
  await dispatch(store,now+600001,async()=>calls++);
  return "retry";
 });
 assert.equal(data.get("alarm"),now+630000);
 await dispatch(store,now+1900000,async()=>{calls++;return "accepted"});
 assert.equal(calls,1);
 assert.equal(data.get("alarm"),now+2400000);
});
test("PushCenter verifies registration and revocation before alarm delivery",async()=>{
 const {store,data}=fixture();
 const center=Object.create(PushCenter.prototype);
 center.state={storage:store};
 center.checkinSecurity=async()=>({revokedBefore:1});
 const send=()=>center.fetch(new Request("https://push.internal",{method:"POST",body:JSON.stringify({
  app:"alfred",epoch:1,action:"voice-reminder",message:"notify me now to leave"
 })}));
 const calls=[];
 center.deliver=async(...args)=>{calls.push(args);return true};
 assert.match((await (await send()).json()).reply,/Queued/);
 await center.alarm();
 assert.equal(calls[0][3],"Reminder: leave");
 await send();
 center.checkinSecurity=async()=>({revokedBefore:2,locked:true});
 await center.alarm();
 assert.equal(calls.length,1);
 assert.equal(data.get(QUEUE).rows.length,0);
 store.list=async()=>new Map();
 center.checkinSecurity=async()=>({revokedBefore:1});
 assert.match((await (await send()).json()).reply,/Enable/);
});
