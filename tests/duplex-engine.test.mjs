import test from "node:test";import assert from "node:assert/strict";import {createDuplexEngine} from "../duplex-engine.mjs";
test("verified interruption cancels previous response",async()=>{const signals=[];const engine=createDuplexEngine({verify:async()=>true,recognize:async x=>x,interrupt:()=>{},respond:async(t,s)=>signals.push(s)});engine.start();await engine.submit("first");await engine.submit("second");assert.equal(signals.length,2);assert.equal(signals[0].aborted,true);assert.equal(signals[1].aborted,false);engine.stop();assert.equal(signals[1].aborted,true);});
test("unverified audio cannot interrupt",async()=>{let count=0;const engine=createDuplexEngine({verify:async()=>false,recognize:async x=>x,interrupt:()=>count++,respond:()=>count++});engine.start();assert.equal(await engine.submit("noise"),false);assert.equal(count,0);});

const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("only verified receipts carry owner identity; partials and echo rejection never cancel the reply",async()=>{
 const calls=[],signals=[],partials=[],proofs=[];
 const engine=createDuplexEngine({
  verify:async x=>x==="owner"?{matched:true,text:"Read my notes"}:{matched:false},
  recognize:async(x,proof)=>{proofs.push(proof);return proof.text},
  route:(text,meta)=>{calls.push([text,meta.ownerVerified]);return text==="echo"?null:text},
  respond:async(text,signal)=>signals.push(signal),onPartial:text=>partials.push(text)
 });
 engine.start();assert.equal(await engine.submit("owner"),true);
 assert.equal(await engine.submit("other"),false);
 assert.equal(engine.acceptTranscript("echo"),false);
 engine.partial("some words");await tick();
 assert.equal(signals[0].aborted,false);assert.equal(proofs.length,1);assert.deepEqual(partials,["some words"]);
 assert.equal(engine.acceptTranscript("new question"),true);await tick();
 assert.equal(signals[0].aborted,true);assert.deepEqual(calls,[["Read my notes",true],["echo",false],["new question",false]]);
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
