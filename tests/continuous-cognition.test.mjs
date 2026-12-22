import test from "node:test";
import assert from "node:assert/strict";
import {advanceCognition as step} from "../research/continuous-cognition.mjs";
const goals=[{id:"g",authorized:true,priority:1}];
test("observations accumulate across serialized state",()=>{let s=step({}, {id:"a",type:"observation",goalId:"g",at:100000},goals);s=step(JSON.parse(JSON.stringify(s)),{id:"b",type:"observation",goalId:"g",at:100001},goals);assert.equal(s.assessment.selected.goalId,"g");});
test("outcomes update predictions exactly once",()=>{const e={id:"a",type:"outcome",goalId:"g",status:"success",at:100000};const s=step({},e,goals);assert.deepEqual(s.predictions.g,{success:2,failure:1});assert.equal(step(s,e,goals),s);});
test("revoked goals lose predictions and initiative",()=>{const s=step({}, {id:"a",type:"outcome",goalId:"g",status:"success",at:100000},goals);const n=step(s,{id:"b",type:"tick",at:100001},[]);assert.deepEqual(n.predictions,{});assert.equal(n.assessment.selected,null);});
test("reject out of order events",()=>{const s=step({}, {id:"a",type:"tick",at:100000},goals);assert.throws(()=>step(s,{id:"b",type:"tick",at:99999},goals));});

test("revoked observations cannot reappear after reauthorization",()=>{let s=step({}, {id:"a",type:"observation",goalId:"g",at:100000},goals);s=step(s,{id:"b",type:"tick",at:100001},[]);assert.deepEqual(s.observations,[]);s=step(s,{id:"c",type:"tick",at:100002},goals);assert.equal(s.assessment.selected,null);});
test("prototype-named goals retain ordinary prediction counters",()=>{for(const id of ["__proto__","constructor","toString"]){const s=step({}, {id:"a",type:"outcome",goalId:id,status:"success",at:100000},[{id,authorized:true,priority:1}]);assert.equal(Object.hasOwn(s.predictions,id),true);assert.deepEqual(s.predictions[id],{success:2,failure:1});}});
