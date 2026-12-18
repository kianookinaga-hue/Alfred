import test from "node:test";
import assert from "node:assert/strict";
import {createAuditoryCore} from "../auditory-core.mjs";
const tick=()=>new Promise(r=>setTimeout(r,0));
test("verified speech delivered",async()=>{const out=[];const c=createAuditoryCore({verify:async()=>true,recognizer:{recognize:async()=> "hello"},onFinal:t=>out.push(t)});c.start();assert.equal(c.submit(new Float32Array(16)),true);await tick();assert.deepEqual(out,["hello"]);});
test("unverified speech never recognized",async()=>{let called=false;const c=createAuditoryCore({verify:async()=>false,recognizer:{recognize:async()=>{called=true}},onFinal:()=>assert.fail()});c.start();c.submit(new Float32Array(16));await tick();assert.equal(called,false);});
test("stopped session cannot deliver stale transcript",async()=>{let release;const c=createAuditoryCore({verify:async()=>true,recognizer:{recognize:()=>new Promise(r=>release=r)},onFinal:()=>assert.fail()});c.start();c.submit(new Float32Array(16));await tick();c.stop();release("stale");await tick();});
test("invalid and oversized audio rejected",()=>{const c=createAuditoryCore({verify:async()=>true,recognizer:{recognize:async()=>""},onFinal:()=>{},maxSamples:16});c.start();assert.equal(c.submit(new Float32Array(17)),false);assert.equal(c.submit(new Float32Array(0)),false);});
