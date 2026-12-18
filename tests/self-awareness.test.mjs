import test from "node:test";
import assert from "node:assert/strict";
import { AWARENESS_KEY, awarenessCycle, awarenessIntent, buildAwareness, describeAwareness, awarenessContext, awarenessAlertEligible, readAreaForecast } from "../self-awareness.js";
import { PushCenter } from "../notifications.js";
const HOUR=3600000, now=Date.parse("2026-12-17T21:00:00-10:00");
function store(){
 const data=new Map();
 const s={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)},delete:async k=>data.delete(k),list:async({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix))),transaction:async fn=>fn(s)};
 return {s,data};
}
const readable=value=>({ok:true,value});
test("snapshot records evidence without copying raw memories, notes, appointments, credentials or sensor data",()=>{
 const data={history:readable([{content:"PRIVATE CONVERSATION"}]),facts:readable(["PRIVATE FACT"]),notes:readable([{title:"PRIVATE NOTE"}]),organizer:readable([{kind:"event",title:"PRIVATE EVENT",date:"2026-12-17",time:"22:00",done:false}]),engineering:readable({at:new Date(now-10).toISOString(),ok:true,checks:[]}),desktop:readable({updated:now-3000,openApps:["PRIVATE APP"]})};
 const snap=buildAwareness({env:{AI:{},ELEVENLABS_API_KEY:"SECRET"},data,notifications:[{epochValid:true,receipt:{at:now-60000,accepted:true,error:"PRIVATE TOKEN"}}],now});
 assert.equal(snap.memory.history,1);assert.equal(snap.schedule.nextAppointmentAt,now+HOUR);assert.equal(snap.devices.phoneDisplayVerified,false);
 assert.equal(snap.environment.locationIsLive,false);assert.equal(snap.environment.ambientMicrophone,false);assert.equal(snap.environment.ambientCamera,false);
 assert.equal(snap.system.diagnostics,"passed");assert.equal(snap.system.configurationIsNotLiveHealth,true);
 assert.doesNotMatch(JSON.stringify(snap),/PRIVATE|SECRET/);
});
test("unknown or stale readings never become positive health claims",()=>{
 const snap=buildAwareness({data:{engineering:readable({at:new Date(now-2*HOUR).toISOString(),ok:true,checks:[]}),history:{ok:false}},now});
 assert.equal(snap.memory.history,null);assert.equal(snap.system.diagnostics,"unavailable");
 assert.match(describeAwareness(snap,now),/do not have a fresh engineering report/);
 assert.match(describeAwareness(snap,now+HOUR),/stale/);
 assert.match(awarenessContext(snap,now+HOUR),/unavailable or stale/);
 assert.equal(awarenessIntent("Alfred, are you self-aware?"),true);
 assert.equal(awarenessIntent("What can you do on your own?"),true);
 assert.equal(awarenessIntent("Open my notes"),false);
});
test("scheduled awareness runs at night, persists counts, avoids duplicate and repeated forecast calls",async()=>{
 const {s,data}=store();let t=now,requests=0,mirror=null;
 const env={MEMORY:{get:async key=>key==="alfred-unified-history"?[{content:"private"}]:null,put:async(k,v)=>{assert.equal(k,AWARENESS_KEY);mirror=JSON.parse(v);}}};
 const opts={clock:()=>t,security:async()=>({revokedBefore:2}),fetchForecast:async()=>{requests++;return {source:"National Weather Service",fetchedAt:t,forecast:"Partly cloudy",temperature:76,unit:"F"}}};
 const first=await awarenessCycle(env,s,t,2,opts);
 assert.equal(first.cycles,1);assert.equal(mirror.memory.history,1);assert.equal(requests,1);
 assert.equal((await awarenessCycle(env,s,t,2,opts)).cycles,1);
 t+=15*60000;assert.equal((await awarenessCycle(env,s,t,2,opts)).cycles,2);assert.equal(requests,1);
 t+=HOUR;await awarenessCycle(env,s,t,2,opts);assert.equal(requests,2);assert.equal(data.get(AWARENESS_KEY).cycles,3);
});
test("lockdown and security revocation prevent a background snapshot",async()=>{
 const {s}=store();let reads=0,checks=0;const env={MEMORY:{get:async()=>{reads++;return null}}};
 assert.equal(await awarenessCycle(env,s,now,2,{security:async()=>({locked:true,revokedBefore:2}),clock:()=>now}),null);assert.equal(reads,0);
 assert.equal(await awarenessCycle(env,s,now,2,{security:async()=>({revokedBefore:++checks===1?2:3}),clock:()=>now,fetchForecast:async()=>null}),null);
 assert.equal(await s.get(AWARENESS_KEY),undefined);
});
test("system alert requires two fresh consecutive real failures and respects local quiet hours",()=>{
 const t=Date.parse("2026-12-17T12:00:00-10:00"),data={engineering:readable({ok:false,at:new Date(t).toISOString(),checks:[{name:"memory-read",ok:false}]})};
 const first=buildAwareness({data,now:t});assert.equal(awarenessAlertEligible(first,null,t),false);
 const second=buildAwareness({data,previous:first,now:t+900000});assert.equal(awarenessAlertEligible(second,null,t+900000),true);
 assert.equal(awarenessAlertEligible(second,{at:t},t+900000),false);
 assert.equal(awarenessAlertEligible(second,null,now),false);
});
test("forecast validation does not invent weather or return a live owner location",async()=>{
 const f=await readAreaForecast(now,async()=>Response.json({properties:{updateTime:new Date(now-1000).toISOString(),periods:[{name:"Tonight",temperature:75,temperatureUnit:"F",shortForecast:"Partly cloudy"}]}}));
 assert.equal(f.area,"Honolulu area");assert.equal(f.forecast,"Partly cloudy");assert.equal(await readAreaForecast(now,async()=>Response.json({properties:{}})),null);
});
test("awareness alert dispatch is opt-in through existing Alfred check-ins, deduplicated and security-gated",async()=>{
 const t=Date.parse("2026-12-17T12:00:00-10:00"),{s}=store(),center=Object.create(PushCenter.prototype);
 center.state={storage:s};center.checkinSecurity=async()=>({revokedBefore:2});
 const delivered=[];center.deliver=async(...args)=>{delivered.push(args);return true};
 await s.put("sub:alfred:one",{app:"alfred",epoch:2});
 const snap={watch:{issueKey:"memory-read",consecutive:2}};
 await s.put("checkins-enabled",false);assert.equal(await center.notifyAwareness(snap,2,t),false);
 await s.put("checkins-enabled",true);center.checkinSecurity=async()=>({locked:true,revokedBefore:2});assert.equal(await center.notifyAwareness(snap,2,t),false);
 center.checkinSecurity=async()=>({revokedBefore:2});assert.equal(await center.notifyAwareness(snap,2,t),true);
 assert.equal(await center.notifyAwareness(snap,2,t+900000),false);assert.equal(delivered.length,1);
});
test("awareness timeline records real transitions instead of private content or invented thoughts",()=>{
 const first=buildAwareness({data:{history:readable([])},now});
 const second=buildAwareness({data:{history:readable([{content:"private"}])},previous:first,now:now+900000});
 assert.ok(second.timeline.some(x=>x.kind==="memory-history-count"&&x.before===0&&x.after===1));
 assert.ok(!JSON.stringify(second.timeline).includes("private"));
});
