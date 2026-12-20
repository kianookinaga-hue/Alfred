import test from "node:test";
import assert from "node:assert/strict";
import {runConversation} from "../conversation-model.js";

const options={messages:[{role:"user",content:"Tell me something encouraging."}],stream:true,interactiveVoice:true,max_tokens:180,temperature:.2};
const model="@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const stream=()=>new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"Ready, sir."}\n\ndata: [DONE]\n\n'));c.close();}});
test("Workers-first is an owner opt-in; client options alone cannot switch provider",async()=>{
 const old=globalThis.fetch;let calls=0,workers=0;
 globalThis.fetch=async url=>{
  calls++;
  if(String(url).includes("models?pageSize"))return Response.json({models:[{name:"models/gemini-3.5-flash-lite",supportedGenerationMethods:["generateContent"]}]});
  return new Response('data: {"candidates":[{"content":{"parts":[{"text":"Ready, sir."}]}}]}\n\n',{headers:{"Content-Type":"text/event-stream"}});
 };
 try{
  const env={GEMINI_API_KEY:"synthetic",AI:{async run(){workers++;return stream();}}};
  const result=await runConversation(env,model,options);
  assert.match(await new Response(result).text(),/Ready, sir/);
  assert.equal(workers,0);assert.equal(calls,2);
  const fast=await runConversation({...env,ALFRED_VOICE_WORKERS_FIRST:"1"},model,options);
  assert.match(await new Response(fast).text(),/Ready, sir/);
  assert.equal(workers,1);assert.equal(calls,2);
  const typed=await runConversation({...env,ALFRED_VOICE_WORKERS_FIRST:"1"},model,{...options,interactiveVoice:false});
  assert.match(await new Response(typed).text(),/Ready, sir/);
  assert.equal(workers,1);assert.equal(calls,3);
 }finally{globalThis.fetch=old;}
});
test("failed opted-in Workers stream falls back once rather than repeating it",async()=>{
 const old=globalThis.fetch;let calls=0,workers=0;
 globalThis.fetch=async()=>{calls++;return new Response('data: {"candidates":[{"content":{"parts":[{"text":"Fallback, sir."}]}}]}\n\n',{headers:{"Content-Type":"text/event-stream"}})};
 try{
  const result=await runConversation({GEMINI_API_KEY:"synthetic",ALFRED_VOICE_WORKERS_FIRST:"1",AI:{async run(){workers++;throw Error("unavailable");}}},model,options);
  assert.match(await new Response(result).text(),/Fallback, sir/);
  assert.equal(workers,1);assert.equal(calls,1);
 }finally{globalThis.fetch=old;}
});
