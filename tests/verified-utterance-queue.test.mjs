import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
test("owner verification queues incoming utterances in order, bounds backlog and discards stale results",async()=>{
 let active=true;const seen=[],results=[],release=[];let overflow=0;
 const queue=context.createVerifiedUtteranceQueue({verify:u=>{seen.push(u);return new Promise(resolve=>release.push(resolve))},onResult:r=>results.push(r),onOverflow:()=>overflow++,isActive:()=>active,maxPending:2});
 assert.equal(queue.push("first"),true);assert.equal(queue.push("second"),true);assert.equal(queue.push("third"),true);assert.equal(queue.push("overflow"),false);
 assert.deepEqual(seen,["first"]);assert.equal(overflow,1);
 release.shift()({matched:true,text:"first"});await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(seen,["first","second"]);
 release.shift()({matched:false});await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(seen,["first","second","third"]);
 active=false;queue.clear();release.shift()({matched:true,text:"stale"});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(results,[{matched:true,text:"first"},{matched:false}]);assert.equal(queue.push("after stop"),false);
});
