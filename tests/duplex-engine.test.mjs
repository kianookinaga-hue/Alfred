import test from "node:test";import assert from "node:assert/strict";import {createDuplexEngine} from "../duplex-engine.mjs";
test("verified interruption cancels previous response",async()=>{const signals=[];const engine=createDuplexEngine({verify:async()=>true,recognize:async x=>x,interrupt:()=>{},respond:async(t,s)=>signals.push(s)});engine.start();await engine.submit("first");await engine.submit("second");assert.equal(signals.length,2);assert.equal(signals[0].aborted,true);assert.equal(signals[1].aborted,false);engine.stop();assert.equal(signals[1].aborted,true);});
test("unverified audio never reaches local recognition or interrupts",async()=>{let count=0,recognized=false;const engine=createDuplexEngine({verify:async()=>false,recognize:async x=>{recognized=true;return x},interrupt:()=>count++,respond:()=>count++});engine.start();assert.equal(await engine.submit("noise"),false);assert.equal(recognized,false);assert.equal(count,0);});

const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("only owner-verified audio reaches recognition; partials never cancel the reply",async()=>{
 const calls=[],signals=[],partials=[],proofs=[];
 const engine=createDuplexEngine({
  verify:async x=>x[0]===2?{matched:false}:{matched:true},
  recognize:async(x,proof)=>{proofs.push(proof);return x[0]===1?"Read my notes":x[0]===2?"rejected":"new question"},
  route:(text,meta)=>{calls.push([text,meta.ownerVerified]);return text},
  respond:async(text,signal)=>signals.push(signal),onPartial:text=>partials.push(text)
 });
 engine.start();assert.equal(await engine.submit(new Float32Array([1])),true);
 assert.equal(await engine.submit(new Float32Array([2])),false);
 assert.equal(proofs.length,1);
 engine.partial("some words");await tick();
 assert.equal(signals[0].aborted,false);assert.equal(proofs.length,1);assert.deepEqual(partials,["some words"]);
 assert.equal(await engine.submit(new Float32Array([3])),true);await tick();
 assert.equal(signals[0].aborted,true);assert.deepEqual(calls,[["Read my notes",true],["new question",true]]);
 engine.stop();assert.equal(signals[1].aborted,true);
});
test("audio backlog is bounded and a revoked session cannot publish delayed verification",async()=>{
 const release=[],seen=[],responses=[];let overflow=0;
 const engine=createDuplexEngine({maxPending:1,verify:x=>{seen.push(x);return new Promise(r=>release.push(r))},recognize:async x=>x,respond:x=>responses.push(x),onOverflow:()=>overflow++});
 engine.start();const one=engine.submit("first"),two=engine.submit("second");
 assert.equal(await engine.submit("third"),false);assert.equal(overflow,1);
 engine.stop();assert.equal(await two,false);engine.start();const fresh=engine.submit("fresh");
 release.shift()(true);assert.equal(await one,false);await tick();
 assert.deepEqual(seen,["first","fresh"]);release.shift()(true);
 assert.equal(await fresh,true);assert.deepEqual(responses,["fresh"]);
});

test("voice intake timings distinguish verification, local recognition, and backlog without exposing audio",async()=>{
 let now=100;const seen=[];let unblock;
 const engine=createDuplexEngine({clock:()=>now,verify:async audio=>{if(audio==="first"){await new Promise(r=>{unblock=r});}now+=25;return {matched:true}},recognize:async audio=>{now+=90;return audio},respond:async(text,signal,meta)=>seen.push(meta)});
 engine.start();const a=engine.submit("first");now=110;const b=engine.submit("second");now=120;unblock();
 assert.equal(await a,true);assert.equal(await b,true);
 assert.deepEqual(seen,[{ownerVerified:true,timing:{queueMs:0,verificationMs:45,recognitionMs:90}},{ownerVerified:true,timing:{queueMs:125,verificationMs:25,recognitionMs:90}}]);
 engine.stop();
});
