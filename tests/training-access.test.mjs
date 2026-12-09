import test from "node:test";
import assert from "node:assert/strict";
import {trainingIntent,readTraining,saveTraining,validateTraining} from "../training-access.js";
import {lessons} from "../training-core.js";
test("training requests resolve without a model",()=>{assert.equal(trainingIntent("Alfred, begin today's training"),"next");assert.equal(trainingIntent("My training progress"),"status");assert.equal(trainingIntent("Training weekly schedule"),"plan");assert.equal(trainingIntent("List my notes"),null);});
test("shared training results are validated and read back",async()=>{
 let value;const memory={put:async(k,v)=>{value=JSON.parse(v)},get:async()=>value};
 assert.match((await readTraining(memory,"status")).reply,/No academy progress/);
 const l=lessons[0],row={id:l.id,answers:l.quiz.map(q=>q.answer),practice:true};
 assert.equal((await saveTraining(memory,[row])).completed,1);
 assert.match((await readTraining(memory,"status")).reply,/1 of 17/);
 assert.match((await readTraining(memory,"next")).reply,new RegExp(lessons[1].title));
 assert.equal((await saveTraining(memory,[{...row,answers:[999]}])).status,400);
 assert.throws(()=>validateTraining([row,row]));
});
