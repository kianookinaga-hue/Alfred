import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const ctx=vm.createContext({});
vm.runInContext(await readFile(new URL("../speech-queue.js",import.meta.url),"utf8"),ctx);
const cases=[
 ["Certainly, sir. ","Certainly, sir."],
 ["I spoke with Dr. Smith yesterday. More","I spoke with Dr. Smith yesterday."],
 ["It was 5. We can proceed now. Next","It was 5. We can proceed now."],
 ["The U.S. is a country. More","The U.S. is a country."],
 ["Certainly, sir.",null],
 ["Sources: Official report. More",null],
 ["I am still generating the answer",null]
];
for(const [partial,expected] of cases)test("early speech: "+partial,async()=>{
 const calls=[];
 const early=new ctx.AlfredEarlySpeech((text,previous)=>{calls.push([text,previous]);return true});
 early.update(partial);early.update(partial);
 assert.deepEqual(calls,expected?[[expected,""]]:[]);
});
test("early speech preserves remainder and ordering",async()=>{
 const calls=[];
 const early=new ctx.AlfredEarlySpeech((text,previous)=>{calls.push([text,previous]);return true});
 early.update("Certainly, sir. I can");
 assert.equal(await early.finish("Certainly, sir. I can do that."),true);
 assert.deepEqual(calls,[["Certainly, sir.",""],["I can do that.","Certainly, sir."]]);
});
