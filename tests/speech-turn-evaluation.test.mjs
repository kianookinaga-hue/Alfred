import test from "node:test";
import assert from "node:assert/strict";
import {evaluateTurns} from "../research/original-audio-model/speech-turn-evaluation.mjs";
test("addressed turn followed by unrelated speech",()=>assert.deepEqual(evaluateTurns([{at:100,addressed:true},{at:3000,addressed:false}],[{at:500},{at:3200}]),{expected:1,correct:1,missed:0,falseReplies:1,latencies:[400],pass:false}));
test("silence and background speech",()=>assert.equal(evaluateTurns([{at:100,addressed:false}],[]).pass,true));
test("duplicate reply",()=>assert.equal(evaluateTurns([{at:100,addressed:true}],[{at:200},{at:300}]).falseReplies,1));
test("late response",()=>assert.equal(evaluateTurns([{at:100,addressed:true}],[{at:2000}]).missed,1));
test("overlapping unrelated speech is conservatively rejected",()=>assert.equal(evaluateTurns([{at:100,addressed:true},{at:200,addressed:false}],[{at:300}]).falseReplies,1));
test("missing annotation",()=>assert.throws(()=>evaluateTurns([{at:100}],[])));
