import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
const begin=html.indexOf('"use strict";\n\n(() => {\n\n  const KEY = "wayne-alfred-memory-v1"');
const end=html.indexOf("</script>",begin);
assert.ok(begin>=0&&end>begin);
test("interruption does not lock the brain or append stale assistant memories",async()=>{
 const requests=[],saved=new Map();
 const context=vm.createContext({
  window:{},localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},
  AbortController,AbortSignal,TextDecoder,setTimeout,clearTimeout,console,getAccessKey:()=>"test",
  fetch:(_url,opts)=>new Promise(resolve=>requests.push({resolve,body:JSON.parse(opts.body)}))
 });
 vm.runInContext(await readFile(new URL("../speech-queue.js",import.meta.url),"utf8"),context);
 vm.runInContext(html.slice(begin,end),context);
 const brain=context.window.WayneBrain,first=new AbortController(),second=new AbortController();
 const a=brain.respond("Tell me a story",true,first.signal);assert.equal(requests.length,1);
 first.abort();
 const rejected=assert.rejects(a,{name:"AbortError"});
 const b=brain.respond("Actually do something different",true,second.signal);
 assert.equal(requests.length,2);
 assert.equal(requests[1].body.history.at(-1).content,"Tell me a story");
 requests[0].resolve(Response.json({reply:"OLD answer"}));await rejected;
 await assert.rejects(brain.respond("Third overlapping request",true,new AbortController().signal),/Previous conversation turn is still active/);
 assert.equal(requests.length,2);
 requests[1].resolve(Response.json({reply:"NEW answer"}));assert.equal(await b,"NEW answer");
 assert.deepEqual(JSON.parse(JSON.stringify(brain.getHistory())).map(x=>[x.role,x.content]),[
 ["user","Tell me a story"],["user","Actually do something different"],["assistant","NEW answer"]
 ]);
});
