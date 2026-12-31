import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {conversationStream,makeConversationOptions} from "../alfred-core.mjs";
import {runConversation} from "../conversation-model.js";
const ctx=vm.createContext({});
vm.runInContext(await readFile(new URL("../speech-queue.js",import.meta.url),"utf8"),ctx);
const encoder=new TextEncoder(),decoder=new TextDecoder();
const source=()=>new ReadableStream({start(c){c.enqueue(encoder.encode('data: {"response":"I am listening, sir"}\n\ndata: [DONE]\n\n'));c.close();}});
test("V19 tail synthesis can begin before memory persistence, DONE still waits",async()=>{
 let release, saved=false;
 const gate=new Promise(r=>release=r);
 const reader=conversationStream(source(),{speechPipeline:true,onComplete:async()=>{await gate;saved=true;}}).getReader();
 const first=decoder.decode((await reader.read()).value);
 assert.match(first,/I am listening/);
 const marker=decoder.decode((await reader.read()).value);
 assert.match(marker,/speechReady/);assert.equal(saved,false);
 const spoken=[];const early=new ctx.AlfredEarlySpeech(t=>{spoken.push(t);return true;});
 early.seal("I am listening, sir");assert.deepEqual(spoken,["I am listening, sir"]);
 release();assert.match(decoder.decode((await reader.read()).value),/DONE/);assert.equal(saved,true);
 assert.equal(await early.finish("I am listening, sir"),true);assert.equal(spoken.length,1);
});
test("V19 speculative drafts are stable, cancellable, read-only and deduplicated",()=>{
 let callback;const prepared=[];
 const spec=new ctx.AlfredSpeculativeTurn({classify:t=>t==="hello"?"here":null,prepare:k=>prepared.push(k),delay:fn=>{callback=fn;return 1;},cancel:()=>{callback=null;}});
 spec.observe("hello");spec.observe("hello set a timer");assert.equal(callback,null);
 spec.observe("hello");callback();spec.observe("hello");assert.deepEqual(prepared,["here"]);
 spec.clear();assert.equal(spec.draft,"");
});
test("V19 non-Gemini Worker goes directly to one existing inference",async()=>{
 let calls=0;const stream=source();
 const result=await runConversation({AI:{run:async()=>{calls++;return stream;}}},"test-model",{messages:[{role:"user",content:"Hello"}],stream:true});
 assert.equal(result,stream);assert.equal(calls,1);
});
test("V19 casual variants keep normal chain for detailed questions",()=>{
 const turn={context:{},profile:{facts:[]},history:[]};
 const options=message=>makeConversationOptions({message,turn,persona:"Alfred",stream:true});
 assert.equal(options("Hey Alfred, how are you doing?").max_tokens,60);
 assert.equal(options("How are you doing the deployment?").max_tokens,600);
});
