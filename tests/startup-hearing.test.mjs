import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createStartupHearing} from "../startup-hearing.mjs";
import {createDuplexEngine} from "../duplex-engine.mjs";
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){
 const controller=new AbortController(),calls=[];let finish,fail,deadline;
 const recognizer={load:()=>new Promise((resolve,reject)=>{finish=resolve;fail=reject;}),async recognize(pcm){calls.push(pcm);return "Good morning, Alfred.";}};
 const hearing=createStartupHearing({recognizer,signal:controller.signal,setTimer:fn=>{deadline=fn;return 1;},clearTimer:()=>{deadline=null;}});
 return {hearing,controller,calls,finish:()=>finish(),fail:()=>fail(Error("model failed")),expire:()=>deadline?.()};
}
test("early verified speech can wait while the model loads and is decoded once ready",async()=>{
 const f=fixture(),routed=[];
 const duplex=createDuplexEngine({verify:async()=>({matched:true}),recognize:audio=>f.hearing.recognize(audio),route:text=>{routed.push(text);return text;},respond:async()=>{}});
 duplex.start();const pcm=new Float32Array([.1,.2]);const request=duplex.submit(pcm);
 await tick();assert.equal(f.hearing.ready,false);assert.deepEqual(f.calls,[]);assert.deepEqual(routed,[]);
 f.finish();assert.equal(await request,true);assert.equal(f.hearing.ready,true);assert.equal(f.calls[0],pcm);assert.deepEqual(routed,["Good morning, Alfred."]);duplex.stop();
});
test("rejecting pre-ready speech on the owner gate never sends it to the model",async()=>{
 const f=fixture(),duplex=createDuplexEngine({verify:async()=>({matched:false}),recognize:audio=>f.hearing.recognize(audio),respond:async()=>assert.fail("unexpected response")});
 duplex.start();assert.equal(await duplex.submit(new Float32Array([1])),false);await tick();f.finish();await f.hearing.loaded;assert.deepEqual(f.calls,[]);duplex.stop();
});
test("a warmup timeout drops the phrase rather than transcribing it later",async()=>{
 const f=fixture(),pending=f.hearing.recognize("old");await tick();f.expire();await assert.rejects(pending,/still preparing/);f.finish();await f.hearing.loaded;assert.deepEqual(f.calls,[]);assert.equal(await f.hearing.recognize("new"),"Good morning, Alfred.");assert.deepEqual(f.calls,["new"]);
});
test("only one phrase may wait in startup, and cancellation drops it",async()=>{
 const f=fixture(),pending=f.hearing.recognize("first");await tick();await assert.rejects(f.hearing.recognize("second"),/preparing/);f.controller.abort();await assert.rejects(pending,/abort/i);f.finish();await assert.rejects(f.hearing.loaded,/abort/i);assert.deepEqual(f.calls,[]);
});
test("model load failure is explicit and does not decode the captured phrase",async()=>{
 const f=fixture(),pending=f.hearing.recognize("first");await tick();f.fail();await assert.rejects(pending,/model failed/);assert.deepEqual(f.calls,[]);assert.equal(f.hearing.ready,false);
});
test("app attaches capture independently of model warmup, with verified-only speech and readiness-gated initiative",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8"),start=html.slice(html.indexOf("async function startBarge("),html.indexOf("let captureSpeakerAbort;"));
 assert.ok(start.indexOf("const hearingPreparation")<start.indexOf("getUserMedia"));
 assert.ok(start.indexOf("const speaker=await speakerStatus")<start.indexOf("captureSource.connect"));
 assert.ok(start.indexOf("captureSource.connect")<start.indexOf("startup.loaded.then"));
 assert.match(start,/micGraphReady&&startup.ready/);
 assert.match(start,/if\(!startup.ready&&duplex.recognitionPending\)/);
 assert.match(start,/verify:frames=>verifiedMode\?ownerSpeakerRequest\("turn"/);
 assert.match(start,/recognize:frames=>startup.recognize\(localAudio\(frames\)\)/);
});
