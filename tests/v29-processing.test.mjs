import test from "node:test";
import assert from "node:assert/strict";
import {readJsonBatch,jsonReadScope} from "../read-batch.mjs";
import {runAlfredConversation} from "../brain.js";
import {finishTurn} from "../alfred-core.mjs";
import {prioritizeTasks,localClockReply} from "../decision-core.js";
import {dailyPlan} from "../executive-core.js";
import {advanceRuntime,runtimeContext} from "../persistent-runtime.js";
import {readVoiceAwareness} from "../voice-initiative.js";
const T=Date.parse("2026-12-31T20:00:00Z");
function fixture(initial={}){
 const data=new Map(Object.entries(initial)),calls=[];
 const memory={getWithMetadata:async()=>{},get:async(keys,type)=>{calls.push(keys);return Array.isArray(keys)?new Map(keys.map(k=>[k,structuredClone(data.get(k)??null)])):structuredClone(data.get(keys)??null);},put:async(k,v)=>data.set(k,JSON.parse(v))};
 return {data,calls,memory};
}
test("V29 batches concurrent JSON reads and deduplicates only within one read scope",async()=>{
 const f=fixture({a:{count:1},b:"two"});
 const s=jsonReadScope(f.memory);
 const result=await Promise.all([s.get("a","json"),s.get("b","json"),s.get("a","json")]);
 assert.deepEqual(result,[{count:1},"two",{count:1}]);assert.deepEqual(f.calls,[["a","b"]]);
 f.data.set("a",{count:2});
 assert.deepEqual(await jsonReadScope(f.memory).get("a","json"),{count:2});
 assert.equal(f.calls.length,2);
});
test("V29 failed bulk reads fall back per key and preserve null vs read failure",async()=>{
 const calls=[],m={getWithMetadata(){},async get(key){calls.push(key);if(Array.isArray(key)||key==="bad")throw Error("unavailable");return key==="missing"?null:3;}};
 const result=await readJsonBatch(m,["bad","missing","valid"]);
 assert.equal(result.get("bad").ok,false);assert.deepEqual(result.get("missing"),{ok:true,value:null});assert.deepEqual(result.get("valid"),{ok:true,value:3});
 assert.equal(calls.length,4);
 const s=jsonReadScope(m);await assert.rejects(s.get("bad","json"),/unavailable/);
});
test("V29 context uses one storage batch; substantive questions preserve exact notification text, simple greetings avoid round trip",async()=>{
 const f=fixture({"alfred-profile-v2":{version:2,facts:["I prefer dark interfaces"]},"alfred-organizer-v1":[]});
 let notifications=0,models=[],prompts=[];
 const env={MEMORY:f.memory,PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:async()=>{notifications++;return Response.json({history:{version:1,records:[{app:"alfred",body:"Exact saved notification",status:"accepted"}]}});}})},AI:{run:async(model,opt)=>{models.push(model);prompts.push(opt.messages[0].content);return {response:"A fixture reply."};}}};
 const body={history:[{role:"user",content:"Earlier question"},{role:"assistant",content:"Earlier answer"}]};
 const run=message=>runAlfredConversation(message,env,{body,authorizedEpoch:0,model:"quality-model",extraContext:async(_,e)=>{await e.MEMORY.get("duty","json");return "Duty context";}});
 await run("Hello");assert.equal(notifications,0);assert.equal(f.calls.filter(Array.isArray).length,1);assert.ok(f.calls[0].includes("duty"));assert.match(prompts[0],/dark interfaces/);assert.match(prompts[0],/understated British/);
 f.calls.length=0;await run("Explain the design");assert.equal(notifications,1);assert.equal(models[1],"quality-model");assert.match(prompts[1],/Exact saved notification/);assert.match(prompts[1],/Duty context/);assert.equal(f.calls.filter(Array.isArray).length,1);
 assert.equal(f.data.get("alfred-unified-history").at(-1).content,"A fixture reply.");
});
test("V29 context suppresses only exact redundant text and retains timing and distinct voice content",()=>{
 const view={observedAt:T,voice:{recent:[{role:"user",content:"Same text",at:T-10,kind:"turn"},{role:"assistant",content:"Distinct private reply",at:T,kind:"turn"}]}};
 const context=runtimeContext(view,T,[{role:"user",content:"Same text"}]);assert.match(context,/Same text present in recent conversation/);assert.match(context,/Distinct private reply/);assert.match(runtimeContext(view,T,[]),/"content":"Same text"/);
});
test("V29 bounded priority selection preserves full sorted ordering and date semantics",()=>{
 const rows=Array.from({length:500},(_,i)=>({kind:i%13===0?"event":"task",done:i%7===0,title:"Task "+i,date:i%4===0?"invalid":i%4===1?"2026-12-30":i%4===2?"2026-12-31":"2027-01-01",time:i%2?"12:00":"09:00"}));
 const sorted=prioritizeTasks(rows,new Date(T));
 assert.deepEqual(prioritizeTasks(rows,new Date(T),{limit:3}),sorted.slice(0,3));
 assert.deepEqual(dailyPlan(rows,new Date(T)).tasks,sorted.filter(x=>!x.date||x.date<="2026-12-31").slice(0,5));
});
test("V29 clock fast path is deterministic and does not hijack ambiguous or foreign time queries",()=>{
 assert.match(localClockReply("Alfred, what time is it?",new Date(T)),/10:00 AM HST/);
 assert.match(localClockReply("what's today's date?",new Date(T)),/December 31, 2026/);
 for(const s of ["what time is it in Tokyo","what time is my appointment?","what day is it in London?","explain the time","what's the date of my appointment"])assert.equal(localClockReply(s,new Date(T)),null);
});
test("V29 background runtime and foreground awareness batch storage without changing goal evidence",async()=>{
 const f=fixture({"alfred-organizer-v1":[{kind:"task",title:"Private task",done:false,date:"2026-12-31"}]});
 const data=new Map(),store={get:async k=>data.get(k),put:async(k,v)=>data.set(k,v),transaction:fn=>fn(store)};
 const env={MEMORY:f.memory};
 const r=await advanceRuntime(env,store,{kind:"session",id:"event"},0,{clock:()=>T,security:async()=>({revokedBefore:0})});
 assert.equal(r.view.continuousCore.metrics.reviews,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0].length,10);
 f.calls.length=0;await readVoiceAwareness(env,T,0);assert.equal(f.calls.length,1);assert.equal(f.calls[0].length,5);
});
test("V29 completed-turn history and deterministic preference update overlap, both finish before completion",async()=>{
 let savePending,profilePending,done=false;
 const m={get:key=>key==="alfred-unified-history"?new Promise(r=>savePending=r):key==="alfred-profile-v2"?new Promise(r=>profilePending=r):Promise.resolve(null),put:async()=>{}};
 const p=finishTurn(m,"I prefer dark interfaces","Noted.",{profile:{facts:[],clearedAt:0}}).then(()=>done=true);
 await new Promise(r=>setImmediate(r));assert.ok(savePending);assert.ok(profilePending);assert.equal(done,false);
 profilePending({version:2,facts:[]});await new Promise(r=>setImmediate(r));assert.equal(done,false);
 savePending([]);await p;assert.equal(done,true);
});
