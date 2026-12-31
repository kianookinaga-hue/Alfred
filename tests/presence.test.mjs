import test from "node:test";
import assert from "node:assert/strict";
import {presenceStep,presenceView,presenceQuestion} from "../presence.js";
import {buildVoiceAwareness} from "../voice-initiative.js";
import "../pocket-voice-core.js";
const H=3600000,t=Date.parse("2026-06-10T10:00:00-10:00");
const turn=(user,old={},at=t)=>presenceStep(old,{kind:"turn",user},at);
const s=turn("I'm still working on the Batcomputer. Personal detail here.");
test("unprompted continuity waits for daylight, quiet, and an actual playback receipt",()=>{
 assert.equal(presenceQuestion(s,t+H),null);
 const q=presenceQuestion(s,t+2*H);
 assert.match(q.text,/Batcomputer/);
 assert.ok(!JSON.stringify(s).includes("Personal detail"));
 assert.equal(presenceQuestion(s,t+12*H),null);
 assert.equal(presenceQuestion(s,t+49*H),null);
 assert.equal(presenceQuestion(turn("Hello",s,t+2*H),t+2*H),null);
 const heard=presenceStep(s,{kind:"initiative",source:q.id},t+2*H);
 assert.equal(presenceQuestion(heard,t+4*H),null);
});
test("natural completion, pause, negative intent and resume",()=>{
 assert.ok(!turn("I don't want to work on my project").pending);
 assert.ok(!turn("I'm done",s).pending);
 assert.ok(!turn("I finished the Batcomputer",s).pending);
 assert.ok(turn("I finished the voice",s).pending);
 assert.ok(!turn("I need some space",s).paused);
 assert.equal(presenceQuestion(turn("Not now",s,t+H),t+2*H),null);
 const paused=turn("Stop asking",s);
 assert.equal(paused.paused,true);
 assert.equal(turn("I'm back",paused).paused,false);
 assert.equal(turn("I’m testing the voice").pending.topic,"voice");
 assert.equal(turn("I need to finish my project").pending.topic,"plan");
});
test("critical updates outrank optional conversation, stale mirrors stay silent",()=>{
 const now=t+2*H;
 const runtime={presence:presenceView(s,now),observedAt:now};
 assert.equal(buildVoiceAwareness({runtime},now).events[0].id,s.pending.id);
 assert.equal(buildVoiceAwareness({runtime},now+H).events.length,0);
 assert.equal(buildVoiceAwareness({runtime,engineering:{at:new Date(now).toISOString(),ok:false}},now).events.length,1);
});
test("spoken contractions preserve quoted text, web addresses and identifiers",()=>{
 const render=AlfredPocketVoice.conversational;
 assert.equal(render("I have reviewed the report. I will check again."),"I've reviewed the report. I'll check again.");
 for(const x of ['"I am"','https://example.com','ID_I_AM','I have three tasks.'])assert.equal(render(x),x);
});

test("V13 spoken address cleanup preserves the original voice's ordinary source text",()=>{
 const render=AlfredPocketVoice.conversational;
 assert.equal(render("Master Kiano, I am ready."),"Sir, I'm ready.");
 assert.equal(render("Very good, Master Bruce."),"Very good, sir.");
 assert.equal(render("Take care, Master."),"Take care, sir.");
 for(const sample of ['The master switch is off.','The master recording is ready.','"Master Kiano, wait."','A master carpenter works here.'])assert.equal(render(sample),sample);
});
