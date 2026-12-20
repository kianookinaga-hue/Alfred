import test from "node:test";
import assert from "node:assert/strict";
import "../speech-queue.js";
test("voice starts before the complete reply and never repeats the first sentence",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async(text,previous)=>{sent.push({text,previous});return true;});
 speech.update("I have checked the system");assert.equal(sent.length,0);
 speech.update("I have checked the system. ");assert.equal(sent.length,1);
 speech.update("I have checked the system. Everything is online.");assert.equal(sent.length,1);
 assert.equal(await speech.finish("I have checked the system. Everything is online."),true);
 assert.deepEqual(sent,[{text:"I have checked the system.",previous:""},{text:"Everything is online.",previous:"I have checked the system."}]);
});
test("short replies use one voice request and repeated finish is ignored",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async text=>{sent.push(text);return true;});
 speech.update("Yes, sir.");assert.equal(await speech.finish("Yes, sir."),true);
 assert.equal(await speech.finish("Yes, sir."),false);assert.deepEqual(sent,["Yes, sir."]);
});
test("abbreviations and partial punctuation don't start a premature voice request",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async text=>{sent.push(text);return true;});
 speech.update("The appointment is with Dr. ");assert.equal(sent.length,0);
 assert.equal(await speech.finish("The appointment is with Dr. Smith."),true);
 assert.deepEqual(sent,["The appointment is with Dr. Smith."]);
});


test("ElevenLabs-style incremental input releases a substantial second batch before EOF",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async(text,previous)=>{sent.push(text);return true});
 const first="Certainly, sir.",second="I checked the system and verified that all of the requested components are reachable.",third="Your next step is ready.";
 speech.update(first+" ");
 speech.update(first+" "+second+" ");
 assert.deepEqual(sent,[first,second]);
 speech.update(first+" "+second+" ");assert.equal(sent.length,2);
 assert.equal(await speech.finish(first+" "+second+" "+third),true);
 assert.deepEqual(sent,[first,second,third]);
});
test("incremental text gate defers citations, markup, and short follow-up prose",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async text=>{sent.push(text);return true;});
 speech.update("Certainly, sir. ");
 speech.update("Certainly, sir. A short sentence. ");
 speech.update("Certainly, sir. Sources: A very long citation that should never be submitted as a partial spoken batch. ");
 assert.deepEqual(sent,["Certainly, sir."]);
});
test("rewritten committed prefix cannot enqueue a conflicting final response",async()=>{
 const sent=[];const speech=new globalThis.AlfredEarlySpeech(async text=>{sent.push(text);return true;});
 speech.update("Certainly, sir. ");
 const second="I checked the system and verified that all of the requested components are reachable.";
 speech.update("Certainly, sir. "+second+" ");
 assert.equal(await speech.finish("Certainly, sir. I did not check it."),false);
 assert.deepEqual(sent,["Certainly, sir.",second]);
});
