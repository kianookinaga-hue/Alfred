import test from "node:test";
import assert from "node:assert/strict";
import {notificationCommand as parse,claimNotification,TEST_TEXT} from "../notification-command.mjs";
import {messagePreview} from "../butler-care.mjs";
import {parseReminder} from "../reminders.js";
const now=Date.parse("2027-01-01T12:00:00-10:00");
test("recognizes affirmative spoken and typed requests, never history or hypothetical third-party requests",()=>{
 for(const text of ["Send me a notification","Alfred, can you send me a notification right now?","Could you please test notifications?","Send a notification to my phone","notify me now"])assert.deepEqual(parse(text,now),{op:"send",text:TEST_TEXT},text);
 for(const text of ["What notification did you send?","Don't send me a notification","If I ask you to send me a notification","Write a notification","List reminders"])assert.equal(parse(text,now),null,text);
 assert.equal(parse("Send a notification to Kyan in ten minutes",now).op,"invalid");
 assert.equal(parse("Can you send notifications?",now).op,"help");
 assert.equal(parse("Send me a notification in bananas",now).op,"invalid");
});
test("explicit message stays private; scheduled push uses Messages only",()=>{
 const custom=parse('send me a notification saying "Private appointment"',now);
 assert.equal(custom.text,"Private appointment");assert.notEqual(messagePreview("explicit-notification-message-1",custom.text),custom.text);
 assert.equal(messagePreview("explicit-notification-test-1",TEST_TEXT),TEST_TEXT);
 for(const text of ["send me a notification in ten minutes","Can you notify me in ten minutes to check supplies?","send me a notification to review my calendar in ten minutes"]){
  const r=parse(text,now);assert.equal(r.op,"schedule",text);assert.equal(r.command.at,now+600000);assert.equal(r.command.messagesOnly,true);
 }
 assert.equal(parseReminder("Could you remind me in ten minutes to check my calendar?",now).at,now+600000);
});
test("duplicate immediate push claimed atomically, expires after bounded cooldown, epoch isolated",async()=>{
 const map=new Map(),store={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v),transaction:fn=>fn(store)};
 assert.ok(await claimNotification(store,1,now));
 assert.equal(await claimNotification(store,1,now+29999),null);
 assert.ok(await claimNotification(store,1,now+30000));
 assert.ok(await claimNotification(store,2,now+30001));
});
