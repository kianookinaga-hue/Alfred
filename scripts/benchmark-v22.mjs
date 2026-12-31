// Reproducible warm CPU-only comparison; no device, network or AI charges.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {currentContext} from "../alfred-core.mjs";
const baseline=process.argv[2];
if(!baseline)throw Error("Usage: node scripts/benchmark-v22.mjs /path/to/V21/alfred-core.mjs");
const oldSource=readFileSync(baseline,"utf8").replace(/from "(\.\/[^"]+)"/g,(_,p)=>'from "'+pathToFileURL(resolve(p)).href+'"');
const old=(await import("data:text/javascript;base64,"+Buffer.from(oldSource).toString("base64"))).currentContext;
const inputs=Array.from({length:200},(_,i)=>({now:Date.UTC(2026,11,31,9,59)+i*60000,desktop:{updated:Date.UTC(2026,11,31,9,59),openApps:["files"]},state:{goals:["finish project"]}}));
for(const q of inputs)if(JSON.stringify(old(q))!==JSON.stringify(currentContext(q)))throw Error("Context differs");
function measure(fn){const t=performance.now();for(const q of inputs)fn(q);return (performance.now()-t)/inputs.length;}
const samples=[[],[]];
for(let i=0;i<7;i++){for(const j of i%2?[1,0]:[0,1])samples[j].push(measure(j?currentContext:old));}
const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
const a=median(samples[0]),b=median(samples[1]);
console.log(JSON.stringify({scope:"warm context construction only; actual Node CPU wall clock; no KV, provider, recognition, neural synthesis or audio scheduling",iterations:inputs.length*7,baselineMs:a,v22Ms:b,speedup:a/b},null,2));
