import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createLocalRecognizer} from "../auditory-recognizer.mjs";
import {createDuplexEngine} from "../duplex-engine.mjs";

const audio=new Float32Array(160).fill(.04);
function harness(handler){
 const created=[],loads=[],calls=[],statuses=[];
 const recognizer=createLocalRecognizer({quality:"moonshine",onStatus:(s,q)=>statuses.push([s,q]),makeWorker:()=>{
  const w={quality:null,terminated:false,terminate(){this.terminated=true;},postMessage(msg){
   calls.push(msg.type);if(msg.type==="load"){w.quality=msg.quality;loads.push(msg.quality);}
   queueMicrotask(()=>{if(!w.terminated)handler(w,msg,(data)=>w.onmessage({data}));});
  }};created.push(w);return w;
 }});
 return {recognizer,created,loads,calls,statuses};
}
test("Quick startup failure switches once to local Whisper and stays warm",async()=>{
 const h=harness((w,m,send)=>m.type==="load"?send(w.quality==="moonshine"?{type:"error",message:"model unavailable"}:{type:"ready",quality:"tiny"}):send({type:"result",text:"Hello Alfred."}));
 assert.equal(await h.recognizer.recognize(audio),"Hello Alfred.");
 assert.equal(await h.recognizer.recognize(audio),"Hello Alfred.");
 assert.deepEqual(h.loads,["moonshine","tiny"]);
 assert.ok(h.statuses.some(x=>x[0]==="recovering"&&x[1]==="tiny"));
 assert.equal(h.created[0].terminated,true);h.recognizer.close();
});
test("worker crash during recognition recovers retained audio once",async()=>{
 const h=harness((w,m,send)=>m.type==="load"?send({type:"ready"}):w.quality==="moonshine"?w.onerror():send({type:"result",text:"How are you?"}));
 assert.equal(await h.recognizer.recognize(audio),"How are you?");
 assert.deepEqual(h.loads,["moonshine","tiny"]);
 assert.equal(h.calls.filter(x=>x==="transcribe").length,2);h.recognizer.close();
});
test("uncertain words are not retried as confirmed commands",async()=>{
 const h=harness((_w,m,send)=>send(m.type==="load"?{type:"ready"}:{type:"uncertain"}));
 await assert.rejects(h.recognizer.recognize(audio),e=>e.uncertain===true);
 assert.deepEqual(h.loads,["moonshine"]);assert.equal(h.calls.filter(x=>x==="transcribe").length,1);h.recognizer.close();
});
test("explicit close during model loading cannot restart a worker or send PCM",async()=>{
 const h=harness(()=>{});const pending=h.recognizer.recognize(audio);
 h.recognizer.close();
 await assert.rejects(pending,/Local recognizer closed/);
 await assert.rejects(h.recognizer.recognize(audio),/Local recognizer closed/);
 assert.deepEqual(h.loads,["moonshine"]);assert.equal(h.calls.includes("transcribe"),false);
});
test("truthful active model status reports internal fallback",async()=>{
 const h=harness((_w,m,send)=>send(m.type==="load"?{type:"ready",quality:"tiny"}:{type:"result",text:"Hello"}));
 await h.recognizer.recognize(audio);assert.ok(h.statuses.some(s=>s[0]==="ready"&&s[1]==="tiny"));h.recognizer.close();
});
test("blank and rejected owner speech reports reason but never publishes or interrupts",async()=>{
 const rejected=[],routed=[];let proof=false,recognition=0;
 const d=createDuplexEngine({verify:async()=>({matched:proof}),recognize:async()=>{recognition++;return "[BLANK_AUDIO]";},route:s=>routed.push(s),interrupt:()=>assert.fail("interrupted"),respond:()=>assert.fail("responded"),onRejected:r=>rejected.push(r)});
 d.start();assert.equal(await d.submit(audio),false);assert.equal(recognition,0);
 proof=true;assert.equal(await d.submit(audio),false);assert.equal(recognition,1);
 assert.deepEqual(rejected,["speaker","empty"]);assert.deepEqual(routed,[]);d.stop();
});
test("blank fast decode can recover only explicitly safe conversational acknowledgements",async()=>{
 const code=readFileSync(new URL("../whisper-trial-worker.js",import.meta.url),"utf8");
 const scope={self:{navigator:{userAgent:"iPhone"},postMessage(){}},clearTimeout,setTimeout};
 vm.createContext(scope);
 vm.runInContext(code+'\nthis.testReview=async(text,first,audio=new Float32Array(160),shortMismatch=false)=>{checker=Promise.resolve(async()=>({text}));return review(audio,first,{},{shortMismatch})};this.implausiblyLong=implausiblyLong;this.voicedSpanMs=voicedSpanMs',scope);
 assert.equal((await scope.testReview("Hello Alfred.","[BLANK_AUDIO]")).text,"Hello Alfred.");
 for(const candidate of ["Open BatVision","Remind me to call David","delete a note","Run diagnostics","Please turn off the lights"]){
  const result=await scope.testReview(candidate,"");assert.equal(result.uncertain,true,candidate);
 }
 assert.equal((await scope.testReview("","")).text,"");
 assert.equal((await scope.testReview("Remind me in ten minutes to leave","Remind me in two minutes to leave")).uncertain,true);
});

test("short wake hallucination is checked acoustically, not replaced automatically",async()=>{
 const code=readFileSync(new URL("../whisper-trial-worker.js",import.meta.url),"utf8");
 const scope={self:{navigator:{userAgent:"iPhone"},postMessage(){}},clearTimeout,setTimeout};
 vm.createContext(scope);
 vm.runInContext(code+'\nthis.check=implausiblyLong;this.span=voicedSpanMs;this.reviewWith=async(other,first,a)=>{checker=Promise.resolve(async()=>({text:other}));return review(a,first,{},{shortMismatch:implausiblyLong(first,a)})}',scope);
 const short=new Float32Array(16000*2);short.fill(.04,6400,16000); // 600 ms voiced + padding
 const long=new Float32Array(16000*3).fill(.04);
 const hallucinated="We've got a lot of things to do";
 assert.equal(scope.span(short),600);
 assert.equal(scope.check(hallucinated,short),true);
 assert.equal(scope.check("Hey Alfred",short),false);
 assert.equal(scope.check(hallucinated,long),false);
 assert.equal((await scope.reviewWith("Hey Alfred",hallucinated,short)).text,"Hey Alfred");
 assert.equal((await scope.reviewWith("Open BatVision",hallucinated,short)).uncertain,true);
 assert.equal((await scope.reviewWith("Something else",hallucinated,short)).uncertain,true);
 assert.equal((await scope.reviewWith("Hey Alfred",hallucinated,long)).uncertain,true);
});
