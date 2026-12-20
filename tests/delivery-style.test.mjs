import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {deliveryInstruction} from "../delivery-style.js";
import {spokenAnswer} from "../spoken-answer.js";
import "../speech-queue.js";
const plain=[
 "I couldn't check that. The Batcomputer is offline.",
 "Good evening. How did your day go?",
 "It's 72 degrees, sir. Your appointment is at 3:30 PM.",
 "The value is 2**3**4, not 234.",
 "The note costs $12.50. The reading is -3.5.",
 "Use `__init__` and `2**3**4` exactly."
];
const formatted=[
 ["**Good news.** Everything is ready. [1]","Good news. Everything is ready."],
 ["## System status\nThe Batcomputer is connected.","System status:\nThe Batcomputer is connected."],
 ["- Your first appointment is at 3:30 PM\n- The second is at 5 PM","Your first appointment is at 3:30 PM.\nThe second is at 5 PM."],
 ["I found the [official report](https://example.com/report) [1].\nSources: Official website.","I found the official report."],
 ["That is *excellent* work.","That is excellent work."],
 ["I can't confirm it.\n**References**:\nhttps://example.org","I can't confirm it."],
];
test("speech-only formatting removes display artifacts and preserves precise words and numbers",()=>{
 for(const row of plain)assert.equal(spokenAnswer(row),row);
 for(const [raw,expected] of formatted){
  assert.notEqual(raw,expected);assert.equal(spokenAnswer(raw),expected);
  assert.equal(globalThis.AlfredSpokenText(raw),expected);assert.equal(spokenAnswer(expected),expected);
 }
 console.log("synthetic delivery fixtures: all "+formatted.length+" rich replies cleaned; "+plain.length+" plain/factual/code replies unchanged");
});
test("delivery guidance teaches conversational examples while preserving permissions and facts",()=>{
 const spoken=deliveryInstruction({spoken:true,detailed:false}),detailed=deliveryInstruction({spoken:true,detailed:true}),written=deliveryInstruction({spoken:false,detailed:false});
 for(const phrase of ["at most once","one to three natural sentences","actual answer","ordinary contractions","confirmed tool receipts","Not yet. The tests passed, but it isn't live.","never invent their actions","Never imply actual feelings, consciousness"])assert.ok(spoken.includes(phrase),phrase);
 assert.match(spoken,/words will be spoken aloud/);assert.match(detailed,/do not truncate/);assert.doesNotMatch(written,/words will be spoken aloud/);
});
test("streaming ordinary speech remains fast; rich text waits for final complete reply",async()=>{
 const calls=[];let q=new globalThis.AlfredEarlySpeech(t=>{calls.push(t);return true});
 q.update("Welcome back. How was");assert.deepEqual(calls,["Welcome back."]);
 assert.equal(await q.finish("Welcome back. How was work?"),true);
 assert.deepEqual(calls,["Welcome back.","How was work?"]);
 for(const raw of ["**Good news.** Everything is ready.","## Status. Everything is ready.","Read the [official report. More](https://example.com)."]){
  calls.length=0;q=new globalThis.AlfredEarlySpeech(t=>{calls.push(t);return true});q.update(raw);assert.equal(calls.length,0,raw);assert.equal(await q.finish(raw),true);assert.deepEqual(calls,[raw]);
 }
});
test("actual app supplies cleaned text to original speech without changing its memory or provider",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/<script src="spoken-text.js\?v=1"><\/script>/);
 assert.match(html,/let rest=AlfredSpokenText\(String\(segment\)\)/);
 assert.match(html,/await pocketEngine.generate\(line,onChunk\)/);
 assert.match(html,/const reply = await \(direct \|\| brain.respond\(heard,true,controller.signal,full=>early.update\(full\)\)\)/);
 assert.match(html,/reportRuntimeEvent\("turn",\{user:heard,assistant:reply/);
});
