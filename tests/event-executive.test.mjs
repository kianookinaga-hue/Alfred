import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import { eventExecutiveCycle, parseReviewChoice, selectReview, reviewEvidence } from "../event-executive.js";
import { executiveStatus, summarizeExecutive } from "../autonomous-executive.js";
import { offerExecutiveReview, pushApi } from "../notifications.js";
const now=Date.parse("2026-12-18T03:30:00-10:00"), min=60000;
const ok=async()=>({locked:false,revokedBefore:1});
function setup(){
 const data=new Map(),kv=new Map(),reads=[],writes=[];let queue=Promise.resolve();
 const store={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,structuredClone(v))},transaction:fn=>{const p=queue.then(()=>fn(store));queue=p.catch(()=>{});return p}};
 kv.set("alfred-organizer-v1",[{id:"x",kind:"task",title:"Sensitive private task",date:"2026-12-18",done:false}]);
 kv.set("engineering:last-report",{at:new Date(now).toISOString(),ok:true,checks:[{name:"memory-read",ok:true}]});
 kv.set("alfred-unified-history",[{role:"assistant",content:"Private prior answer"},{role:"user",content:"You misheard me. Private correction."}]);
 const env={MEMORY:{get:async key=>{reads.push(key);return kv.get(key)??null},put:async()=>{writes.push("unexpected");throw Error("No writes allowed")}}};
 return {store,env,kv,data,reads,writes};
}
const run=(h,time,choose,source="conversation",security=ok,epoch=1)=>eventExecutiveCycle(h.env,h.store,{source,now:time,epoch},{choose,security,clock:()=>time});
test("review may happen at any time, does not use a scheduled window, and never sends titles/transcripts to model",async()=>{
 const h=setup();
 const result=await run(h,now,async(_env,ctx)=>{
  assert.equal(ctx.pendingDueTasks,1);assert.equal(ctx.feedback.transcript,1);
  assert.doesNotMatch(JSON.stringify(ctx),/Sensitive|Private|correction\./);return "feedback-review";
 });
 assert.equal(result.eventCycles,1);assert.equal(result.activity[0].source,"event");
 assert.equal(result.lastResult.job,"feedback-review");assert.deepEqual(result.lastResult.result.priorities,["transcript"]);
 assert.equal(h.writes.length,0);assert.match(summarizeExecutive(result),/new application activity/);
});
test("duplicate evidence and simultaneous events never create multiple model calls",async()=>{
 const h=setup();let calls=0;
 const choose=async()=>{calls++;return "daily-plan"};
 await Promise.all([run(h,now,choose),run(h,now,choose,"calendar")]);
 await run(h,now+10*min,choose);
 assert.equal(calls,1);assert.equal((await executiveStatus(h.store)).cycles,1);
});
test("new evidence enables a new choice but no review is forced",async()=>{
 const h=setup();
 await run(h,now,async()=>"task-review");
 h.kv.set("alfred-organizer-v1",[]);
 await run(h,now+3*min,async()=>"idle","calendar");
 const status=await executiveStatus(h.store);
 assert.equal(status.eventCycles,2);assert.equal(status.activity[0].outcome,"idle");
 assert.equal(status.lastResult.job,"task-review");assert.equal(h.writes.length,0);
});
test("missing data and invalid jobs cannot become claimed completion",async()=>{
 const h=setup();h.kv.clear();
 await run(h,now,async()=>"task-review");
 assert.equal((await executiveStatus(h.store)).activity[0].outcome,"insufficient-evidence");
 h.kv.set("alfred-organizer-v1",[]);
 await run(h,now+3*min,async()=>"delete-files");
 assert.equal((await executiveStatus(h.store)).activity[0].outcome,"model-unavailable");
 assert.equal((await executiveStatus(h.store)).lastResult,null);
 for(const job of ["daily-plan","task-review","system-review","feedback-review","idle"])assert.equal(parseReviewChoice(JSON.stringify({job})),job);
 assert.equal(parseReviewChoice('{"job":"deploy"}'),null);
});
test("rolling attempt budget and cooldown bound costs without scheduling a retry",async()=>{
 const h=setup();let calls=0;
 const choose=async()=>{calls++;return "idle"};
 for(let i=0;i<10;i++){h.kv.set("alfred-organizer-v1",[{kind:"task",title:"Task "+i,date:"2026-12-18",done:false}]);await run(h,now+i*3*min,choose);}
 assert.equal(calls,6);
 h.kv.set("alfred-organizer-v1",[{kind:"task",title:"New task",date:"",done:false}]);
 await run(h,now+24*60*min+1,choose);
 assert.equal(calls,7);
});
test("containment and epoch checks stop work before reading and during inference",async()=>{
 for(const security of [async()=>null,async()=>({locked:true,revokedBefore:1}),async()=>({revokedBefore:2})]){
  const h=setup();assert.equal(await run(h,now,async()=>{throw Error("No inference expected")}, "calendar",security),null);assert.equal(h.reads.length,0);assert.equal(h.data.size,0);
 }
 const h=setup();let locked=false;
 assert.equal(await run(h,now,async()=>{locked=true;return "task-review"},"conversation",async()=>({locked,revokedBefore:1})),null);
 assert.equal((await executiveStatus(h.store)).cycles,0);
});
test("direct-model selection is restricted to aggregate context and an allowlist",async()=>{
 const h=setup(),{context}=await reviewEvidence(h.env,now);
 const chosen=await selectReview(h.env,context,async(_e,_model,options)=>{
  assert.equal(options.privateWriting,true);assert.equal(options.stream,false);
  assert.doesNotMatch(JSON.stringify(options),/Sensitive private task|Private prior answer/);
  return {response:'{"job":"idle"}'};
 });assert.equal(chosen,"idle");
});
test("private event dispatch is nonblocking and public push API cannot invoke it",async()=>{
 const sent=[],promises=[];
 const env={PUSH_CENTER:{idFromName:x=>x,get:()=>({fetch:async(_url,options)=>{sent.push(JSON.parse(options.body));return Response.json({ok:true})}})}};
 offerExecutiveReview({waitUntil:p=>promises.push(p)},env,1,"calendar");
 await Promise.all(promises);
 assert.equal(sent[0].action,"review-opportunity");assert.equal(sent[0].source,"calendar");
 await pushApi(new Request("https://example.org/api/notifications",{method:"POST",headers:{Origin:"https://example.org"},body:JSON.stringify({action:"review-opportunity",source:"calendar"})}),env,"alfred",1);
 assert.equal(sent[1].action,"invalid");
});
test("executive review is no longer executed by scheduled notification ticks; app events are wired",()=>{
 const file=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8");
 assert.doesNotMatch(file("notifications.js"),/await executiveCycle\(/);
 assert.match(file("notifications.js"),/await eventExecutiveCycle\(/);
 assert.match(file("worker.js"),/offerReview\("conversation"\)/);
 assert.match(file("worker.js"),/offerReview\("calendar"\)/);
 assert.match(file("worker.js"),/signature\(report\)!==signature\(previous\)/);
 assert.match(file("brain.js"),/onTurn\(\);controller.enqueue/);
 assert.match(file("calendar-app.js"),/onChange\(\);return json/);
});
