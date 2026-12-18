// Frozen synthetic comparison; no external calls or production settings.
import {reflect} from "../../metacognitive-core.js";
import {forecastChangeSensitive,forecastRecency} from "./change-sensitive-forecast.mjs";
const MIN=60_000, START=Date.parse("2026-01-01T00:00:00Z");
const RUNS=32,SLOTS=128;
const regimes=[
 {name:"stableHealthy",rate:()=>0.90},
 {name:"stableNearChance",rate:()=>0.55},
 {name:"abruptDegradation",rate:i=>i<64?0.90:0.15},
 {name:"abruptRecovery",rate:i=>i<64?0.15:0.90},
 {name:"repeatedChanges",rate:i=>Math.floor(i/24)%2===0?0.85:0.15},
 {name:"linearDrift",rate:i=>0.90-0.80*i/(SLOTS-1)},
 {name:"alternating",rate:i=>i%2===0?1:0},
 {name:"missingDegradation",rate:i=>i<64?0.90:0.15,
  missing:(i,u)=>(i>=56&&i<=69)||u<0.15}
];
const keys=["legacy","changeSensitive","fixedRecency","neutral","persistence"];
function rng(seed){
 let a=seed>>>0;
 return ()=>{
   a=(a+0x6D2B79F5)>>>0;
   let t=Math.imul(a^(a>>>15),a|1);
   t^=t+Math.imul(t^(t>>>7),t|61);
   return ((t^(t>>>14))>>>0)/4294967296;
 };
}
const record=()=>({scored:0,expired:0,missing:0,sums:Object.fromEntries(keys.map(k=>[k,0]))});
function merge(target,source){
 for(const key of keys)target.sums[key]+=source.sums[key];
 target.scored+=source.scored;target.expired+=source.expired;target.missing+=source.missing;
}
function simulate(regime,seed){
 const random=rng(seed),totals=record();
 let state=null,pending=null;
 for(let i=0;i<SLOTS;i++){
   const now=START+i*15*MIN;
   const draw=random(),absence=random();
   const outcome=regime.missing?.(i,absence)?null:draw<regime.rate(i);
   if(outcome===null)totals.missing++;
   // Candidate prediction was frozen on an earlier iteration. Only now is
   // this outcome delivered to the unchanged baseline state machine.
   state=reflect(state,{signals:[],historyReadable:true,engineeringReadable:outcome!==null,
     observation:outcome===null?null:{at:now,ok:outcome},now});
   const scored=state.predictions.at(-1);
   if(scored?.observedAt===now){
     if(!pending||pending.issuedAt!==scored.issuedAt||pending.issuedAt>=now||
       outcome===null||scored.ok!==outcome||pending.legacy!==scored.probability)
       throw Error("Score/issuance mismatch or temporal leakage");
     for(const key of keys)totals.sums[key]+=(pending[key]-Number(outcome))**2;
     totals.scored++;
   }
   if(state.pending?.issuedAt===now){
     const history=state.observations;
     const candidate=forecastChangeSensitive(history,now);
     const recency=forecastRecency(history,now);
     if(!candidate||recency===null||history.some(x=>x.at>now))throw Error("Missing eligible prediction");
     pending={issuedAt:now,legacy:state.pending.probability,
       changeSensitive:candidate.probability,fixedRecency:recency,
       neutral:0.5,persistence:history.at(-1).ok?0.75:0.25};
   }else if(state.pending===null)pending=null;
 }
 totals.expired=state.expired;
 return totals;
}
const overall=record();
let allWon=0,allSeries=0;
const results=regimes.map((regime,index)=>{
 const r=record();let won=0;
 for(let j=0;j<RUNS;j++){
   const seed=(Math.imul(index+1,0x9e3779b9)^Math.imul(j+1,0x85ebca6b))>>>0;
   const trial=simulate(regime,seed);merge(r,trial);
   won+=Number(trial.sums.changeSensitive<trial.sums.legacy);
 }
 merge(overall,r);allWon+=won;allSeries+=RUNS;
 return {regime:regime.name,streams:RUNS,scored:r.scored,missing:r.missing,expired:r.expired,
   candidateWins:won,...Object.fromEntries(keys.map(k=>[k,r.sums[k]/r.scored]))};
});
const aggregate={regime:"overall",streams:allSeries,scored:overall.scored,missing:overall.missing,
 expired:overall.expired,candidateWins:allWon,...Object.fromEntries(keys.map(k=>[k,overall.sums[k]/overall.scored]))};
const byName=Object.fromEntries(results.map(r=>[r.regime,r]));
const delta=name=>byName[name].changeSensitive-byName[name].legacy;
const gate={aggregateBetter:aggregate.changeSensitive<aggregate.legacy,
 degradationBetter:delta("abruptDegradation")<0,recoveryBetter:delta("abruptRecovery")<0,
 stableHealthyWithinTolerance:delta("stableHealthy")<=0.02,
 stableNearChanceWithinTolerance:delta("stableNearChance")<=0.02};
const gatePassed=Object.values(gate).every(Boolean);
const payload={runsPerRegime:RUNS,slotsPerRun:SLOTS,results,aggregate,gate,gatePassed};
if(process.argv.includes("--json"))console.log(JSON.stringify(payload,null,2));
else{
 const rounded=[...results,aggregate].map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,keys.includes(k)?Number(v.toFixed(5)):v])));
 console.table(rounded);console.log({gate,gatePassed});
 console.log("Synthetic prediction errors only. No general-intelligence or consciousness inference.");
}
// No ''test failure'' for a scientific gate failure: the experiment itself
// succeeds when scoring is valid and all metrics are reported.
