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

test("long stable initial clause streams ahead of the full sentence; no repeated or lost words",async()=>{
 const parts=[],speech=new globalThis.AlfredEarlySpeech(async text=>{parts.push(text);return true;});
 const opening="I have checked the connection to every registered device,";
 const full=opening+" and all systems are responding normally.";
 speech.update(opening);assert.deepEqual(parts,[]);
 speech.update(opening+" ");assert.deepEqual(parts,[]);
 speech.update(opening+" and");assert.deepEqual(parts,[]);
 speech.update(opening+" and all");assert.deepEqual(parts,[opening]);
 speech.update(full+" ");assert.deepEqual(parts,[opening]);
 assert.equal(await speech.finish(full),true);
 assert.equal(parts.join(" "),full);
});

test("a complete sentence is preferred; dependent fragments, numbers and markup wait",()=>{
 const partials=[
 "If the connection to every registered device is available, then",
 "I have checked the connection to devices 1, 2, 3 and 4",
 "I have checked the connection to **every registered device**, and",
 "I have checked the connection to every registered device and, uh",
 "Certainly, sir, I will check it",
 "I have checked the connection to every registered device, which",
 "I have checked the connection to every registered device, Anderson",
 "The current amount is 1,000 dollars",
 "Sources: I have checked the connection to every registered device, and"
 ];
 for(const partial of partials){
  const sent=[],q=new globalThis.AlfredEarlySpeech(text=>{sent.push(text);return true;});
  q.update(partial);assert.deepEqual(sent,[],partial);
 }
 const sent=[],q=new globalThis.AlfredEarlySpeech(text=>{sent.push(text);return true;});
 const full="I have checked the connection to every registered device, and all systems are responding normally.";
 q.update(full+" ");assert.deepEqual(sent,[full]);
});
