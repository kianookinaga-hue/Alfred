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
test('short complete answers start before the second sentence, without replay',async()=>{
 const sent=[]
 const speech=new AlfredEarlySpeech(text=>{sent.push(text);return true})
 speech.update("Yes, sir. Let")
 assert.deepEqual(sent,["Yes, sir."])
 await speech.finish("Yes, sir. Let me explain.")
 assert.deepEqual(sent,["Yes, sir.","Let me explain."])
})

test("V49 streams later complete clauses as soon as their boundaries arrive, without duplicating words",async()=>{
 const sent=[];
 const q=new globalThis.AlfredEarlySpeech(t=>{sent.push(t);return true},{terminalBoundary:true,earlyClause:true,realtimeClause:true,continuousClauses:true});
 const prefix="The system is responding. I have checked the local status, and you can continue";
 q.update(prefix);
 assert.deepEqual(sent,["The system is responding.","I have checked the local status,"]);
 const final=prefix+" with your next request.";
 q.update(final);assert.equal(await q.finish(final),true);
 assert.equal(sent.join(" "),final);
});
