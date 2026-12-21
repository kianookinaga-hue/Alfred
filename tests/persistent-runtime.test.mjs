import test from "node:test";
import assert from "node:assert/strict";
import {advanceRuntime,runtimeStatus,cleanRuntimeEvent,curiosityTopic,runtimeIntent,runtimeInterestIntent,runtimeContext,describeRuntime,RUNTIME_KEY,RUNTIME_MIRROR} from "../persistent-runtime.js";
import {buildVoiceAwareness} from "../voice-initiative.js";
const T=Date.parse("2026-12-18T13:00:00-10:00"),MIN=60000;
function setup(){
 let now=T,queue=Promise.resolve(),sec={revokedBefore:1},researches=[],reflections=[];
 const kv=new Map([["alfred-organizer-v1",[{id:"one",kind:"task",title:"Private project",done:false,date:"2026-12-18",time:""}]],["engineering:last-report",{at:new Date(T-500).toISOString(),ok:true,checks:[]}],["batcomputer-bridge-status-v1",{updated:T-500}],["alfred-unified-history",[{role:"user",content:"Can we improve speech recognition?"},{role:"assistant",content:"We can test latency."}]]]);
 const map=new Map(),store={get:async k=>structuredClone(map.get(k)),put:async(k,v)=>{map.set(k,structuredClone(v))},transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 const env={MEMORY:{get:async k=>structuredClone(kv.get(k)),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const opts={clock:()=>now,security:async()=>sec,research:async(_e,topic)=>{researches.push(topic);return [{title:"Public literature record",url:"https://doi.org/10.1234/test",metadata:"Bibliographic metadata only."}]},reflect:async(_e,{historyOverride,canCommit})=>{reflections.push(historyOverride);return await canCommit()?{success:true}:null}};
 const fire=event=>advanceRuntime(env,store,event,1,opts);
 return {kv,map,store,env,opts,fire,researches,reflections,advance:ms=>{now+=ms;},clock:()=>now,lock:()=>{sec={locked:true,revokedBefore:2}}};
}
test("unified runtime reacts to owner turn, persists grounded plan, and records only completed voice receipts",async()=>{
 const f=setup();
 const first=await f.fire({kind:"session",id:"session-1"});
 assert.equal(first.view.voice.completed,0);assert.equal(first.view.world.desktop.state,"connected");assert.equal(first.view.work.plan.tasks,1);assert.equal(f.researches.length,0);
 const event={kind:"turn",id:"utterance-1",user:"Let's improve speech recognition.",assistant:"We can evaluate it.",durationMs:1550};
 const r=await f.fire(event);
 assert.equal(r.view.voice.completed,1);assert.equal(r.view.voice.durationMs,1550);assert.equal(r.view.reflection.status,"completed");assert.equal(f.reflections.length,1);
 assert.equal(f.researches[0],"speech");assert.equal(r.view.research.reports[0].sources[0].url,"https://doi.org/10.1234/test");
 assert.match(describeRuntime(r.view,"research",T),/not full papers/);
 assert.match(runtimeContext(r.view,T),/verified stored receipts/);
 assert.equal((await f.fire(event)).duplicate,true);assert.equal((await runtimeStatus(f.store)).voice.completed,1);
 assert.ok(f.kv.get(RUNTIME_MIRROR));
 const heard=await f.fire({kind:"initiative",id:"speech-2",assistant:"I've located public research references.",source:"runtime:"+r.researchCompleted});
 assert.equal(heard.view.voice.initiatives,1);assert.equal(heard.view.voice.announced.length,1);
 const v=buildVoiceAwareness({runtime:r.view},T);assert.ok(v.events.some(x=>x.id.startsWith("runtime:")&&/references/.test(x.text)));
});
test("confirmed organizer changes are observed immediately without fake tool actions",async()=>{
 const f=setup();await f.fire({kind:"session",id:"session"});
 const rows=[{id:"one",kind:"task",title:"Private project",done:true,date:"2026-12-18",time:""}];
 const v=await f.fire({kind:"organizer",id:"saved-change",rows});
 assert.equal(v.view.world.organizer.tasks,0);assert.equal(v.view.work.plan.tasks,0);assert.equal(f.kv.get("alfred-organizer-v1")[0].done,false);
 assert.match(v.view.ledger[0].summary,/Reviewed/);
 const r=await f.fire({kind:"desktop",id:"display",updated:T});assert.equal(r.view.world.desktop.state,"connected");
});
test("model-independent public lookup is bounded, duplicate concurrency is safe, failures do not invent research",async()=>{
 const f=setup();f.opts.research=async()=>{f.researches.push("attempt");return []};
 await Promise.all([f.fire({kind:"observe",id:"scan-1"}),f.fire({kind:"observe",id:"scan-1"})]);
 assert.equal(f.researches.length,1);assert.equal((await runtimeStatus(f.store)).research.reports.length,0);
 f.advance(MIN);await f.fire({kind:"turn",id:"turn-2",user:"metacognition",assistant:"We can explore that."});assert.equal(f.researches.length,1);
 assert.match(describeRuntime(await runtimeStatus(f.store),"research",f.clock()),/no completed/);
});
test("reflection receives new recorded context after cooldown, then stays idle for unchanged context",async()=>{
 const f=setup();await f.fire({kind:"observe",id:"scan-1"});assert.equal(f.reflections.length,1);
 f.advance(MIN);await f.fire({kind:"turn",id:"turn-1",user:"New idea",assistant:"Good suggestion."});assert.equal(f.reflections.length,1);
 f.advance(15*MIN);await f.fire({kind:"observe",id:"scan-2"});assert.equal(f.reflections.length,2);assert.equal(f.reflections.at(-1).at(-1).content,"Good suggestion.");
 f.advance(15*MIN);await f.fire({kind:"observe",id:"scan-3"});assert.equal(f.reflections.length,2);
});
test("lockdown prevents reads and commits, also revocation during external lookup",async()=>{
 const f=setup();f.lock();assert.equal(await f.fire({kind:"turn",id:"locked",user:"speech recognition",assistant:"Reply"}),null);assert.equal(f.map.has(RUNTIME_KEY),false);
 const g=setup();g.opts.research=async()=>{g.lock();return [{title:"record",url:"https://doi.org/10.1/test",metadata:"metadata"}]};
 assert.equal(await g.fire({kind:"observe",id:"revoked"}),null);
 assert.equal((await runtimeStatus(g.store)).research.reports.length,0);
});
test("client events cannot forge tool results or request arbitrary research",()=>{
 assert.equal(cleanRuntimeEvent({kind:"organizer",id:"fake",rows:[]},{client:true}),null);
 assert.equal(cleanRuntimeEvent({kind:"interest",id:"fake",topic:"speech"},{client:true}),null);
 assert.equal(cleanRuntimeEvent({kind:"interest",id:"fake",topic:"arbitrary"}),null);
 assert.equal(curiosityTopic("Don't research speech recognition"),null);
 assert.equal(curiosityTopic("my phone number 123 speech recognition"),"speech");
 assert.equal(runtimeInterestIntent("Alfred, keep learning about metacognition"),"metacognition");
 assert.equal(runtimeIntent("What have you learned?"),"research");
});

test("new shared text conversation is reflected instead of replaying stale voice history",async()=>{
 const f=setup();await f.fire({kind:"turn",id:"voice",user:"Test voice",assistant:"Voice answer."});
 f.advance(16*MIN);f.kv.set("alfred-unified-history",[{role:"user",content:"New Batcomputer text"},{role:"assistant",content:"Text response"}]);
 await f.fire({kind:"observe",id:"shared"});assert.equal(f.reflections.length,2);assert.equal(f.reflections.at(-1),null);
});
test("runtime tracks active reminder retries without sharing message text or revoked entries",async()=>{
 const f=setup();
 f.map.set("voice-reminders-v1",{rows:[{epoch:1,at:T,retryAt:T+MIN,attempts:1,title:"sensitive reminder"},{epoch:0,at:T}]});
 const result=await f.fire({kind:"session",id:"queue-check"});
 assert.deepEqual(result.view.world.voiceReminders,{pending:1,retrying:1,nextAt:T+MIN});
 assert.ok(!JSON.stringify(result.view).includes("sensitive reminder"));
});
test("a completed voice turn survives a background observation and retires after speech",async()=>{
 const f=setup();
 await f.fire({kind:"turn",id:"open-project",user:"I'm working on my project",assistant:"Of course."});
 f.advance(120*MIN);
 const {view}=await f.fire({kind:"observe",id:"later-scan"});
 assert.equal(view.presence.topic,"Project");
 const q=view.presence.question;
 assert.ok(q);
 await f.fire({kind:"initiative",source:q.id,assistant:q.text,id:"question-played"});
 assert.equal((await runtimeStatus(f.store)).presence.topic,null);
});
