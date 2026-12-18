import test from "node:test";
import assert from "node:assert/strict";
import {forecastChangeSensitive,forecastRecency,HAZARD,FRESH_MS} from "../research/sapience/change-sensitive-forecast.mjs";
const start=1_000_000;
const signal=outcomes=>outcomes.map((ok,i)=>({at:start+i*900_000,ok}));
const issue=rows=>rows.at(-1)?.at??start;
const prediction=rows=>forecastChangeSensitive(rows,issue(rows));
test("minimum evidence and freshness prevent unsupported forecasts",()=>{
  assert.equal(prediction([]),null);
  assert.equal(prediction(signal([true,false])),null);
  const rows=signal([true,false,true]);
  assert.ok(forecastChangeSensitive(rows,issue(rows)+FRESH_MS));
  assert.equal(forecastChangeSensitive(rows,issue(rows)+FRESH_MS+1),null);
});
test("malformed, duplicated, out-of-order and future observations are rejected",()=>{
  const s=signal([true,false,true]);
  for(const rows of [[...s,{at:s.at(-1).at,ok:true}],[s[1],s[0],s[2]],
    [...s,{at:issue(s)+1,ok:true}],[s[0],{at:s[1].at,ok:null},s[2]]]){
    assert.throws(()=>forecastChangeSensitive(rows,issue(s)),TypeError);
    assert.throws(()=>forecastRecency(rows,issue(s)),TypeError);
  }
  assert.throws(()=>prediction(signal(Array(65).fill(true))),TypeError);
});
test("the estimator is bounded away from absolute certainty and mirror symmetric",()=>{
  const rows=signal(Array(64).fill(true));
  const mirror=signal(Array(64).fill(false));
  const p=prediction(rows),q=prediction(mirror);
  assert.ok(p.probability<1-HAZARD/2 && p.probability>0.5);
  assert.ok(q.probability>HAZARD/2 && q.probability<0.5);
  assert.ok(Math.abs(p.probability+q.probability-1)<1e-12);
  assert.ok(p.lastObservationResetProbability>=0&&p.lastObservationResetProbability<=1);
});
test("the posterior agrees with explicit independent enumeration for three observations",()=>{
  // Enumerate all four reset/no-reset histories after the first observation
  // (the prior is identical for either first transition).
  const rows=signal([true,true,false]);
  let total=0,weighted=0;
  for(let bits=0;bits<4;bits++){
    let w=1,s=0,f=0;
    for(let i=0;i<rows.length;i++){
      if(i){const reset=!!(bits&(1<<(i-1)));w*=reset?HAZARD:1-HAZARD;if(reset){s=0;f=0}}
      const p=(s+1)/(s+f+2);
      w*=rows[i].ok?p:1-p;rows[i].ok?s++:f++;
    }
    total+=w;weighted+=w*(s+1)/(s+f+2);
  }
  assert.ok(Math.abs(prediction(rows).probability-((1-HAZARD)*weighted/total+HAZARD*0.5))<1e-12);
});
test("persistent failures revise a formerly healthy expectation faster than a cumulative mean",()=>{
  const rows=signal([...Array(40).fill(true),...Array(5).fill(false)]);
  const legacy=(40+1)/(45+2);
  assert.ok(prediction(rows).probability < legacy-0.20);
  assert.ok(prediction(rows).probability<0.5);
});
test("one unusual check cannot force absolute belief or a status change",()=>{
  const rows=signal([...Array(30).fill(true),false]);
  const p=prediction(rows);
  assert.ok(p.probability>0.5);
  assert.ok(p.probability<1);
});
test("forecast uses only supplied observations; no future, side effects, or mutation",()=>{
  const rows=signal([true,true,false,true]).map(Object.freeze);
  Object.freeze(rows);
  const serialized=JSON.stringify(rows);
  assert.deepEqual(prediction(rows),prediction(rows));
  assert.equal(JSON.stringify(rows),serialized);
  // Time gaps do not get turned into negative checks.
  const delayed=rows.map((r,i)=>({...r,at:r.at+i*900_000}));
  assert.equal(prediction(delayed).probability,prediction(rows).probability);
});
