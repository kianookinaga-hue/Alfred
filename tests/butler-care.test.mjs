import test from "node:test";
import assert from "node:assert/strict";
import {butlerIntent,butlerCommand,claimButler,finishButler,butlerMayDeliver,messagePreview} from "../butler-care.mjs";
const store=()=>{const m=new Map();const x={get:async k=>structuredClone(m.get(k)),put:async(k,v)=>m.set(k,structuredClone(v)),transaction:fn=>fn(x)};return x};
const now=Date.parse("2027-01-01T12:00:00-10:00");
const op=(s,raw,at=now)=>butlerCommand(s,0,butlerIntent(raw,at),at);
test("care schedules are explicitly configured and do not invent a medical routine",async()=>{
 const s=store();
 assert.deepEqual(await claimButler(s,0,[],now),[]);
 assert.match(await op(s,"care reminder glucose daily at 12:05"),/scheduled care reminder 1/i);
 assert.match(await op(s,"care reminder glucose daily at 12:05"),/already scheduled/);
 assert.match(await op(s,"care reminder glucose every 10 minutes"),/No change/);
 assert.equal(butlerIntent("change my insulin dose"),null);
 const due=await claimButler(s,0,[],now+300000);
 assert.equal(due.length,1);assert.match(due[0].text,/cannot see your CGM/);assert.match(due[0].text,/care done 1/);
 assert.deepEqual(await claimButler(s,0,[],now+300000),[]);
 assert.equal(await butlerMayDeliver(s,0,due[0].key,now+300000),true);
 await finishButler(s,0,due[0].key,true);
 assert.match(await op(s,"care done 1",now+600000),/Acknowledged/);
 assert.deepEqual(await claimButler(s,0,[],now+35*60000),[]);
 const next=await claimButler(s,0,[],now+86400000+300000);assert.equal(next.length,1);
 assert.match(await op(s,"care reminders off",now+86400000+300000),/turned off/);
 assert.equal(await butlerMayDeliver(s,0,next[0].key,now+86400000+300000),false);
});
test("one follow-up per accepted unacknowledged occurrence, none after failure",async()=>{
 const s=store();await op(s,"care reminder supplies now");const [r]=await claimButler(s,0,[],now);await finishButler(s,0,r.key,true);
 assert.deepEqual(await claimButler(s,0,[],now+29*60000),[]);
 const follow=await claimButler(s,0,[],now+30*60000);assert.equal(follow.length,1);assert.equal(follow[0].kind,"follow");
 assert.deepEqual(await claimButler(s,0,[],now+35*60000),[]);
 await op(s,"care done 1",now+36*60000);assert.equal(await butlerMayDeliver(s,0,follow[0].key,now+36*60000),false);
 const failed=store();await op(failed,"care reminder wellness now");const [x]=await claimButler(failed,0,[],now);await finishButler(failed,0,x.key,false);assert.deepEqual(await claimButler(failed,0,[],now+35*60000),[]);
});
test("quiet hours skip routine occurrences, calendar settings and deduplication",async()=>{
 const s=store(),quietTime=Date.parse("2027-01-01T22:00:00-10:00");
 await op(s,"care reminder glucose now",quietTime);assert.deepEqual(await claimButler(s,0,[],quietTime),[]);
 const rows=[{id:"x",kind:"event",title:"Test appointment",date:"2027-01-01",time:"12:20"},{id:"y",kind:"task",title:"Not an event",date:"2027-01-01",time:"12:15"},{id:"z",kind:"event",title:"Done",date:"2027-01-01",time:"12:15",done:true}];
 const events=await claimButler(s,0,rows,now);assert.equal(events.length,1);assert.match(events[0].text,/Test appointment/);
 assert.deepEqual(await claimButler(s,0,rows,now+60000),[]);
 await op(s,"calendar reminders off");assert.equal(await butlerMayDeliver(s,0,events[0].key,now),false);
 assert.deepEqual(await claimButler(s,0,[{...rows[0],id:"other"}],now),[]);
 assert.match(await op(s,"care quiet hours 12:00 to 13:00"),/saved/);
 await op(s,"care reminder hydration now");assert.deepEqual(await claimButler(s,0,[],now),[]);
 assert.deepEqual(await claimButler(s,1,[],now),[]);
});

test("natural private notification previews never expose health or event details",()=>{
 assert.equal(messagePreview("butler-reminder-care-1","glucose check 123"),"Sir, it's time for your scheduled check-in.");
 assert.equal(messagePreview("butler-reminder-calendar-1","Private appointment at 12:20"),"Sir, you have something coming up on your schedule.");
 assert.equal(messagePreview("butler-reminder-follow-1","care done 4"),"Sir, did you see my earlier message?");
 assert.equal(messagePreview("voice-reminder-1","private reminder"),"Sir, it's time for your reminder.");
 assert.equal(messagePreview("messages-proactive","Sir, a new research report is ready for review."),"Sir, a new research report is ready for review.");
 assert.equal(messagePreview("messages-proactive","private data"),"Sir, may I have a moment of your time?");
});
