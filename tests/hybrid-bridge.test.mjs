import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const context={URLSearchParams};context.globalThis=context;
vm.runInNewContext(await readFile(new URL("../hybrid-bridge.js",import.meta.url),"utf8"),context);
const h=context.AlfredHybrid;
test("mode is explicit and reply round trips exactly once",()=>{
 assert.equal(h.mode("?hybrid=1"),true);assert.equal(h.mode("?hybrid=0"),false);
 const text="Right away, sir. 100% — 你好 + & # %20";
 assert.equal(h.parse(h.PREFIX+encodeURIComponent(text)),text);
 assert.equal(h.parse("#other=x"),null);
});
test("invalid and oversized payloads are rejected",()=>{
 for(const text of ["","%ZZ","%00","a".repeat(1201)])assert.throws(()=>h.parse(h.PREFIX+text));
});
function harness(){
 let hash="",played=[],messages=[],audio=false,ok=true,cleared=0,ready=0;
 const bridge=h.create({read:()=>hash,clear:()=>{hash="";cleared++},play:async t=>{played.push(t);return ok},show:t=>messages.push(t),canPlay:()=>audio,activate:()=>{audio=true},warm:async()=>{},onReady:()=>ready++});
 return {bridge,send:t=>{hash=h.PREFIX+encodeURIComponent(t);bridge.receive()},played,messages,setOK:v=>ok=v,counts:()=>({cleared,ready})};
}
test("cold page requires explicit gesture, no duplicate replay",async()=>{
 const a=harness();a.send("Right away.");assert.equal(a.played.length,0);assert.equal(a.counts().cleared,1);
 await a.bridge.tap();assert.deepEqual(a.played,["Right away."]);a.bridge.receive();assert.equal(a.counts().ready,1);
});
test("warm armed page autoplays and reports completion",async()=>{
 const a=harness();await a.bridge.tap();a.send("Very good.");await new Promise(setImmediate);
 assert.deepEqual(a.played,["Very good."]);assert.equal(a.counts().ready,1);
});
test("failure retains reply, dismiss discards, close stops intake",async()=>{
 const a=harness();a.send("First");a.setOK(false);assert.equal(await a.bridge.tap(),false);
 assert.equal(a.bridge.state().pending,true);a.bridge.dismiss();assert.equal(a.bridge.state().pending,false);
 a.bridge.close();a.send("Second");assert.deepEqual(a.played,["First"]);
});
test("a second incoming reply does not replace pending text",async()=>{
 const a=harness();a.send("First");a.send("Second");await a.bridge.tap();assert.deepEqual(a.played,["First"]);
});
test("UI uses local-only renderer and disables Safari capture in hybrid mode",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 assert.match(html,/enabled:!hybridMode&&handsFreePreference/);
 assert.match(html,/play:text=>speakOriginal\(text,cloneEpoch\)/);
 assert.match(html,/if\(!hybridMode\)void voiceSession.toggle/);
 assert.match(html,/history.replaceState\(null,"",location.pathname\+location.search\)/);
 assert.equal(h.NEXT,"shortcuts://run-shortcut?name=Alfred");
});
