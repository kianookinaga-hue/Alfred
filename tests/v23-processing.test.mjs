import test from "node:test";
import assert from "node:assert/strict";
import {prepareTurn,relevantFacts} from "../alfred-core.mjs";
import {liveSnapshot} from "../live-awareness.js";
import {advanceRuntime} from "../persistent-runtime.js";
import {cognitiveCycle} from "../cognitive-core.js";
import {readNotificationHistory} from "../notification-memory.js";
const T=Date.parse("2026-12-31T20:00:00Z");
test("V23 active history avoids two KV reads but empty/invalid history still falls back",async()=>{
 const reads=[];
 const memory={get:async key=>{reads.push(key);return key==="alfred-profile-v2"?{version:2,facts:[]}:key==="alfred-unified-history"?[{role:"assistant",content:"stored"}]:null;}};
 const turn=await prepareTurn(memory,"question",{now:T,clientHistory:[{role:"assistant",content:"active"}]});
 assert.equal(turn.history[0].content,"active");assert.equal(reads.length,6);assert.ok(!reads.some(k=>k.includes("history")||k==="alfred-conversations"));
 reads.length=0;
 assert.equal((await prepareTurn(memory,"question",{now:T,clientHistory:[{role:"invalid",content:"ignored"}]})).history[0].content,"stored");
 assert.equal(reads.length,8);
});
test("V23 bounded fact ranking has exact V22 order including repeated words and ties",()=>{
 const facts=Array.from({length:150},(_,i)=>["alpha beta "+i,"beta beta gamma "+i,"gamma project "+i,"unrelated "+i][i%4]);
 for(const q of ["a","beta alpha","project","no matching phrase","alpha beta gamma"]){
  const terms=new Set(q.toLowerCase().match(/[a-z0-9]{4,}/g)||[]);
  const expected=facts.map((fact,i)=>({fact,i,score:(fact.toLowerCase().match(/[a-z0-9]{4,}/g)||[]).filter(w=>terms.has(w)).length})).sort((a,b)=>b.score-a.score||b.i-a.i).slice(0,10).map(x=>x.fact);
  assert.deepEqual(relevantFacts(facts,q),expected);
 }
});
test("V23 next appointment selection preserves same-time order, validity and due counts",()=>{
 const rows=[{kind:"event",done:false,title:"First",date:"2026-12-31",time:"11:00"},{kind:"schedule",done:false,title:"Second",date:"2026-12-31",time:"11:00"},{kind:"event",done:false,title:"Invalid",date:"2026-12-32",time:"10:00"},{kind:"task",done:false,title:"Due",date:"2026-12-30"},{kind:"task",done:true,title:"Done",date:"2026-12-30"}];
 assert.deepEqual(liveSnapshot(rows,null,T),{upcoming:{title:"First",at:T+3600000},dueTasks:1,diagnostic:"unavailable"});
});
test("V23 background snapshot fans out KV and DO reads together, retains authorization",async()=>{
 const pending=[],reads=[];const map=new Map();
 const block=key=>{reads.push(key);return new Promise(r=>pending.push(()=>r(null)));};
 const store={get:key=>key==="alfred-runtime-v1"?Promise.resolve(map.get(key)):block(key),put:async(k,v)=>map.set(k,v),transaction:fn=>fn({get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)})};
 const env={MEMORY:{get:block,put:async()=>{}}};
 const task=advanceRuntime(env,store,{kind:"session",id:"session"},0,{clock:()=>T,security:async()=>({revokedBefore:0})});
 await new Promise(r=>setImmediate(r));assert.equal(reads.length,13);
 for(const resolve of pending)resolve();
 const result=await task;assert.equal(result.view.world.desktop.state,"unknown");
});
test("V23 recorded voice reflection does not retrieve unused history",async()=>{
 const reads=[];
 const env={MEMORY:{get:async k=>{reads.push(k);return null},put:async()=>{}},AI:{run:async()=>({response:JSON.stringify({observation:"Recorded observation",goals:[],initiative:""})})}};
 const result=await cognitiveCycle(env,{historyOverride:[{role:"user",content:"Actual voice receipt"}]});
 assert.equal(result.success,true);assert.deepEqual(reads,["alfred-state"]);
});
test("V23 notification request epoch saves one lookup but a fresh center still denies revoked access",async()=>{
 let incidentReads=0,epoch=7;
 const env={INCIDENT_CONTROL:{getByName:()=>({fetch:async()=>{incidentReads++;return Response.json({revokedBefore:epoch})}})},PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:async(_url,init)=>JSON.parse(init.body).epoch===epoch?Response.json({history:{version:1,records:[]}}):new Response(null,{status:403})})}};
 assert.ok(await readNotificationHistory(env,7));assert.equal(incidentReads,0);
 epoch=8;assert.equal(await readNotificationHistory(env,7),null);
 assert.ok(await readNotificationHistory(env));assert.equal(incidentReads,1);
});
