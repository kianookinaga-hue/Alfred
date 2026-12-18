// Development-only comparison: same inputs, with or without retained state.
import {newWorkspace,step,inspect} from "./workspace.mjs";
const obs=(topic,source,value,observedAt)=>({topic,source,value,observedAt});
const mem=(value,at)=>obs("memory.available","memory-check",value,at);
const srv=(value,at)=>obs("service.available","service-check",value,at);
const alt=(value,at)=>obs("service.available","independent-check",value,at);
const fixtures=[
 {name:"Retain recent memory across a quiet cycle", ticks:[[100,[mem(true,100)]],[200,[]]], key:"memory", want:"observed-true"},
 {name:"Discard expired memory",ticks:[[100,[mem(true,100)]],[60200,[]]],key:"memory",want:"unknown"},
 {name:"Revise a corrected observation",ticks:[[100,[mem(false,100)]],[200,[mem(true,200)]]],key:"memory",want:"observed-true"},
 {name:"Reconcile disagreement across cycles",ticks:[[100,[srv(true,100)]],[200,[alt(false,200)]]],key:"service",want:"conflicted"},
 {name:"No unsupported memory status",ticks:[[100,[srv(true,100)]]],key:"memory",want:"unknown"},
 {name:"Do not let delayed stale evidence override newer input",ticks:[[200,[srv(false,200)]],[300,[srv(true,100)]]],key:"service",want:"observed-false"},
];
let workspacePass=0, baselinePass=0;
const results=fixtures.map(f=>{
 let state=newWorkspace(),baseline=newWorkspace();
 for(const [time,input] of f.ticks) {
   state=step(state,input,time);
   baseline=step(newWorkspace(),input,time);
 }
 const a=inspect(state).selfModel[f.key],b=inspect(baseline).selfModel[f.key];
 workspacePass+=Number(a===f.want); baselinePass+=Number(b===f.want);
 return {fixture:f.name,expected:f.want,workspace:a,stateless:b};
});
console.table(results);
console.log(JSON.stringify({developmentFixtures:results.length,workspacePass,statelessPass:baselinePass,interpretation:"Synthetic functional tests only; not consciousness evidence."}));
if(workspacePass!==fixtures.length)process.exitCode=1;
