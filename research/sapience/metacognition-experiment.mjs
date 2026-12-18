// Reproducible synthetic diagnostic experiment, not a test of consciousness.
// Fixed outcomes; every prediction is computed before its target is supplied.
import {reflect,summarizeMetacognition} from "../../metacognitive-core.js";
const MIN=60_000,START=Date.parse("2026-01-01T00:00:00Z");
const sequences = {
  stableHealthy: Array.from({length:36},()=>true),
  intermittentErrors: Array.from({length:36},(_,i)=>i%6!==0),
  abruptChange: Array.from({length:36},(_,i)=>i<18),
  alternating: Array.from({length:36},(_,i)=>i%2===0),
  missingChecks: Array.from({length:36},(_,i)=>i%7===0?null:i%5!==0)
};
const round=x=>x===null?null:Number(x.toFixed(3));
const results=Object.entries(sequences).map(([fixture,outcomes])=>{
  let state=null, lastScored=0, comparison=[];
  for(let i=0;i<outcomes.length;i++){
    const now=START+i*15*MIN;
    const outcome=outcomes[i];
    const prior=state?.pending;
    const lastKnown=state?.observations.at(-1)?.ok;
    state=reflect(state,{signals:[],historyReadable:true,engineeringReadable:outcome!==null,
      observation:outcome===null?null:{at:now,ok:outcome},now});
    if(state.predictions.length>lastScored){
      const score=state.predictions.at(-1);
      if(!prior||score.issuedAt>=score.observedAt||outcome===null)throw Error("Temporal leakage");
      const baseline=lastKnown?.valueOf()?0.75:0.25;
      comparison.push((baseline-Number(score.ok))**2);
      lastScored=state.predictions.length;
    }
  }
  const report=summarizeMetacognition(state,state.recordedAt);
  return {fixture,scored:report.calibration.scored,expired:report.calibration.expired,
    adaptiveBrier:round(report.calibration.brier),neutralBrier:0.25,
    persistenceBrier:round(comparison.length?comparison.reduce((a,b)=>a+b,0)/comparison.length:null)};
});
console.table(results);
console.log("Lower Brier error is better. Hand-designed synthetic fixtures only; no general performance or consciousness conclusion.");
