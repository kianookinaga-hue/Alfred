import test from "node:test";
import assert from "node:assert/strict";
import { dailyPlan, searchFacts, extendedDecision } from "../executive-core.js";
const now=new Date("2026-12-16T03:00:00Z");
const task=(title,date="",time="")=>({kind:"task",title,date,time,done:false});
function fixture(rows=[]){
  const store=new Map([["alfred-organizer-v1",JSON.stringify(rows)]]);
  return {MEMORY:{
    get:async(key,type)=>type==="json"?JSON.parse(store.get(key)??"null"):store.get(key),
    put:async(key,value)=>store.set(key,value),
    delete:async(key)=>store.delete(key),
    list:async({prefix,limit})=>{const keys=[...store.keys()].filter(k=>k.startsWith(prefix));return {keys:keys.slice(0,limit).map(name=>({name})),list_complete:keys.length<=limit};}
  }};
}
test("explicit memories persist, can be corrected, searched and removed",async()=>{
 const env=fixture();
 assert.match(await extendedDecision("Remember fact project: Batcomputer",env,now),/Saved/);
 assert.match(await extendedDecision("Recall fact project",env,now),/Batcomputer/);
 assert.match(await extendedDecision("Correct fact project: Alfred",env,now),/Saved/);
 assert.match(await extendedDecision("Search my saved facts for Alfred",env,now),/project: Alfred/);
 assert.match(await extendedDecision("Forget fact project",env,now),/Removed/);
 assert.match(await extendedDecision("Recall fact project",env,now),/no saved fact/);
});
test("daily plan excludes future and completed tasks and flags same-time appointments",()=>{
 const p=dailyPlan([task("Overdue","2026-12-14"),task("Today","2026-12-15"),task("Future","2026-12-16"),{...task("Done"),done:true},{...task("A","2026-12-15","08:00"),kind:"event"},{...task("B","2026-12-15","08:00"),kind:"schedule"}],now);
 assert.equal(p.today,"2026-12-15");
 assert.deepEqual(p.tasks.map(t=>t.title),["Overdue","Today"]);
 assert.deepEqual(p.conflicts,["08:00"]);
});
test("planning is read-only and works without model credentials",async()=>{
 const env=fixture([task("Finish report","2026-12-15")]);
 env.MEMORY.put=async()=>{throw Error("unexpected write")};
 assert.match(await extendedDecision("Plan my day",env,now),/Finish report/);
 assert.match(await extendedDecision("Check your brain",env,now),/not detected/);
 assert.equal(await extendedDecision("I am sad",env,now),null);
});
test("search ignores unrelated records and ranks matches",()=>{
 assert.deepEqual(searchFacts([{label:"project",value:"Alfred brain"},{label:"pet",value:"Taco"},{label:"brain",value:"Alfred"}],"Alfred brain").map(r=>r.label),["brain","project"]);
});
test("failure is explicit and never reported as success",async()=>{
 const env={MEMORY:{put:async()=>{throw Error("offline")}}};
 assert.match(await extendedDecision("Remember fact test: value",env,now),/No success/);
});
