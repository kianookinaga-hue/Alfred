import test from "node:test";
import assert from "node:assert/strict";
import {liveSnapshot,liveIntent,describeLive,liveDecision,liveHint,readLiveHint} from "../live-awareness.js";
const now=Date.parse("2026-12-17T10:00:00-10:00");
const row=(kind,title,date,time,done=false)=>({kind,title,date,time,done});
const rows=[row("event","Private appointment","2026-12-17","10:30"),row("event","Past","2026-12-17","09:59"),row("event","Completed","2026-12-17","10:01",true),row("event","Invalid","2026-11-31","10:00"),row("task","Overdue","2026-12-16",""),row("task","Later","2026-12-18",""),row("task","Done","2026-12-17","",true)];
test("live briefing selects actual upcoming appointment and dated due tasks",()=>{
 const s=liveSnapshot(rows,{at:new Date(now).toISOString(),ok:true},now);
 assert.equal(s.upcoming.title,"Private appointment");assert.equal(s.dueTasks,1);assert.equal(s.diagnostic,"passed");
 assert.match(describeLive(s,now),/in 30 minutes/);
 assert.equal(liveSnapshot(rows,{at:new Date(now-3600000).toISOString(),ok:false},now).diagnostic,"unavailable");
 assert.equal(liveSnapshot([row("event","Invalid","2026-12-17","25:00")],null,now).upcoming,null);
});
test("natural phrasing is read-only and unrelated requests pass through",async()=>{
 assert.equal(liveIntent("Alfred, bring me up to speed."),true);
 assert.equal(liveIntent("Can you give me a quick update?"),true);
 for(const text of ["delete my calendar","what is the news","give me a weather update"])assert.equal(liveIntent(text),false);
 const env={MEMORY:{get:async key=>key==="alfred-organizer-v1"?rows:null}};
 assert.match(await liveDecision("Alfred, anything coming up?",env,now),/Private appointment/);
 assert.equal(await liveDecision("Hello",env,now),null);
 assert.match(await liveDecision("Give me an update",{MEMORY:{get:async()=>{throw Error("offline")}}},now),/could not retrieve/);
 assert.match(await liveDecision("Give me an update",{MEMORY:{get:async()=>null}},now),/no saved organizer/);
});
test("foreground hints contain no private details and remain silent on empty or failed data",async()=>{
 const s=liveSnapshot(rows,null,now);
 assert.match(liveHint(s,now),/appointment is coming up/);assert.doesNotMatch(liveHint(s,now),/Private/);
 assert.equal(liveHint(liveSnapshot([],null,now),now),null);
 assert.match(liveHint(liveSnapshot([],{at:new Date(now).toISOString(),ok:false},now),now),/system check/);
 assert.equal(await readLiveHint({MEMORY:{get:async()=>null}},now),null);
});
