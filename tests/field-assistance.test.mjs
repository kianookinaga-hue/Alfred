import test from "node:test";
import assert from "node:assert/strict";
import { fieldIntent, fieldDecision } from "../field-assistance.js";
import { extendedDecision } from "../executive-core.js";
const cases=[["Alfred, review my latest note","review"],["what am I missing from my note?","review"],["what should I add to my patrol note","review"],["give me a patrol briefing","brief"],["what should I look out for on my patrol","brief"],["help me with my Instagram narration","narration"],["make a note: review my latest note",null],["read my notes",null],["delete my latest note",null]];
for(const [q,expected] of cases)test(q,()=>assert.equal(fieldIntent(q),expected));
test("latest note feedback is read-only and flags possible omissions",async()=>{
 const env={MEMORY:{get:async key=>{assert.equal(key,"alfred-cloud-notes-v1");return [{content:"old note",modified:1},{content:"At the park I saw a damaged sidewalk.",modified:2}]},put:()=>assert.fail("unexpected write")}};
 const reply=await extendedDecision("Alfred, review my latest note",env);
 assert.match(reply,/when the observation happened/);assert.doesNotMatch(reply,/a broad public location/);assert.match(reply,/not edited/);
});
test("storage failure is reported",async()=>assert.match(await fieldDecision("review my latest note",{MEMORY:{get:async()=>{throw Error("offline")}}}),/could not retrieve/));
test("empty and malformed storage are reported",async()=>{
 assert.match(await fieldDecision("review my latest note",{MEMORY:{get:async()=>[]}}),/no saved shared notes/);
 assert.match(await fieldDecision("review my latest note",{MEMORY:{get:async()=>({})}}),/could not read/);
});
test("briefing and narration work without a model or storage",async()=>{
 assert.match(await extendedDecision("give me a patrol briefing",{}),/do not follow or confront/);
 assert.match(await extendedDecision("help me with my Instagram narration",{}),/remove faces/);
});
