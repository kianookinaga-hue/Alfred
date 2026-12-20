// Local research microbenchmark: excludes capture/encoding/network/UI.
// Times vary by hardware and runtime; not an iPhone or real speech benchmark.
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {SelectiveAcousticDialogue} from "./selective-runtime.mjs";
import {NoveltyAcousticDialogue} from "./novelty-runtime.mjs";
const read=n=>JSON.parse(readFileSync(new URL(n,import.meta.url),"utf8"));
const codec=read("synthetic-weights.json"),seq=read("dialogue-synthetic-weights.json");
const ref=read("novelty-reference.json"),trace=read("novelty-parity.json");
const input=trace.user_tokens.map(x=>Uint8Array.from(x));
const models=[["raw_gate",new SelectiveAcousticDialogue(codec,seq,trace.policy)],
              ["novelty_raw_gate",new NoveltyAcousticDialogue(codec,seq,ref,trace.policy)]];
const results={raw_gate:[],novelty_raw_gate:[]};
for(const [,model] of models)for(let j=0;j<20;j++){
 model.reset();for(const v of input)model.step(v);
}
for(let j=0;j<100;j++)for(const [name,model] of (j%2?models.slice().reverse():models)){
 model.reset();
 for(const v of input){const t=performance.now();model.step(v);results[name].push(performance.now()-t)}
}
const metrics=Object.fromEntries(Object.entries(results).map(([name,times])=>{
 times.sort((a,b)=>a-b);
 return [name,{frames:times.length,p50_ms:times[Math.floor(times.length*.5)],p95_ms:times[Math.floor(times.length*.95)]}];
}));
console.log(JSON.stringify({scope:"local synthetic token step including PCM decode",node:process.version,metrics},null,2));
