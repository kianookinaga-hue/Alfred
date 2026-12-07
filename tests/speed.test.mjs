import test from "node:test";
import assert from "node:assert/strict";
import {needsPersonalTools} from "../intent-routing.js";
import {translateGeminiStream} from "../gemini-stream.js";
import "../speech-queue.js";
const tick=()=>new Promise(r=>setImmediate(r));
test("ordinary conversation skips tools while personal requests still route",()=>{
 for(const text of ["I had a difficult day","Tell me a joke","What do you think about that?","Hello Alfred"])assert.equal(needsPersonalTools(text),false,text);
 for(const text of ["What's on my schedule?","Remember that I work nights","Find my journal entry","Could you create a note?","Open the browser","Review my equipment"])assert.equal(needsPersonalTools(text),true,text);
});
test("Gemini stream preserves a final event without a newline",async()=>{
 const body=new Response('data: {"candidates":[{"content":{"parts":[{"text":"Hello "}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"Kiano."}]}}]}').body;
 const text=await new Response(translateGeminiStream(body)).text();
 assert.match(text,/Hello /);assert.match(text,/Kiano\./);assert.match(text,/\[DONE\]/);
});
test("Gemini stream surfaces provider errors",async()=>{
 const body=new Response('data: {"error":{"message":"failure"}}').body;
 await assert.rejects(new Response(translateGeminiStream(body)).text(),/stream failed/);
});
test("speech prepares one sentence ahead and never overlaps playback",async()=>{
 const events=[];const release=[];
 const q=new AlfredSpeechQueue({
  prepare:async text=>{events.push("prepare "+text);return text},
  play:text=>{events.push("play "+text);return new Promise(r=>release.push(r))}
 });
 const a=q.enqueue("first"),b=q.enqueue("second"),c=q.enqueue("third");
 await tick();
 assert.deepEqual(events,["prepare first","prepare second","play first"]);
 release.shift()(true);await a;await tick();
 assert.deepEqual(events,["prepare first","prepare second","play first","prepare third","play second"]);
 release.shift()(true);await b;await tick();
 assert.equal(events.at(-1),"play third");
 release.shift()(true);assert.equal(await c,true);
});
test("cancel settles old speech immediately and new speech does not wait for it",async()=>{
 let firstSignal;let release;
 const q=new AlfredSpeechQueue({prepare:async(text,signal)=>{if(text==="old")firstSignal=signal;return text},play:text=>text==="old"?new Promise(r=>{release=r}):Promise.resolve(true)});
 const old=q.enqueue("old");await tick();q.cancel();
 assert.equal(await old,false);assert.equal(firstSignal.aborted,true);
 assert.equal(await q.enqueue("new"),true);release(true);
});
test("failed speech cancels later phrases and reports the cause once",async()=>{
 const errors=[];
 const q=new AlfredSpeechQueue({prepare:async()=>{throw Error("quota")},play:async()=>true,onError:e=>errors.push(e.message)});
 const results=await Promise.all([q.enqueue("one"),q.enqueue("two")]);
 assert.deepEqual(results,[false,false]);assert.deepEqual(errors,["quota"]);
});
test("transcription distinguishes permanent provider errors from reconnectable failures",async()=>{
 const {transcriptionFailure}=await import("../realtime-transcription.js");
 assert.equal(transcriptionFailure("quota_exceeded").retryable,false);
 assert.equal(transcriptionFailure("unaccepted_terms").retryable,false);
 assert.equal(transcriptionFailure("rate_limited").retryable,true);
 assert.equal(transcriptionFailure("session_started"),null);
});
