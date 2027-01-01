// Chronological synthetic trials; wall-clock timings measured on this machine.
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {advanceWorkspace,workspaceView} from "../cognitive-workspace.mjs";
const path=process.argv[2];if(!path)throw Error("Usage: node scripts/benchmark-v25.mjs /path/to/V24/cognitive-workspace.mjs");
const old=await import(pathToFileURL(resolve(path)));
const fixed=Date.UTC(2026,11,1),n=200;
let seed=123456;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
const fixtures={stationary:Array.from({length:n},()=>rand()<.85),drift:Array.from({length:n},(_,i)=>rand()<(i<100?.90:.10)),alternating:Array.from({length:n},(_,i)=>i%2===0),bursts:Array.from({length:n},(_,i)=>i%24<18),random:Array.from({length:n},()=>rand()<.5)};
function run(advance,view,values){let s;const start=performance.now();for(let i=0;i<values.length;i++){const now=fixed+i*60000;s=advance(s,{event:{kind:"observe"},world:{diagnostics:{state:values[i]?"passed":"review-required",checkedAt:now}},now}).state;}const ms=(performance.now()-start)/values.length,v=view(s,{},fixed+(values.length-1)*60000);return {ms,brier:v.calibration.brier,scored:v.calibration.scored,bytes:Buffer.byteLength(JSON.stringify(s)),strategy:v.learning?.strategy||"history"};}
const results={};for(const [name,values] of Object.entries(fixtures)){run(old.advanceWorkspace,old.workspaceView,values);run(advanceWorkspace,workspaceView,values);const a=[],b=[];for(let i=0;i<7;i++){a.push(run(old.advanceWorkspace,old.workspaceView,values));b.push(run(advanceWorkspace,workspaceView,values));}const median=x=>({...x[0],ms:+x.map(y=>y.ms).sort((a,b)=>a-b)[3].toFixed(5)});results[name]={v24:median(a),v25:median(b)};}
console.log(JSON.stringify({scope:"Synthetic report sequences; local measured wall-clock per workspace event (ms), 7 repeats. No live inference or speech.",results},null,2));
