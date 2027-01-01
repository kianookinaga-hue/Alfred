import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {conversationStream} from "../alfred-core.mjs";
import {runAlfredConversation} from "../brain.js";

test("V30 separates provider first visible text from response headers, without another inference", async()=>{
 const memory={get:async k=>k==="alfred-profile-v2"?{version:2,facts:[]}:null,put:async()=>{}};
 let calls=0,controller;
 const upstream=new ReadableStream({start(c){controller=c}});
 const result=await runAlfredConversation("Explain the system",{MEMORY:memory,AI:{run:async(model,opt)=>{calls++;assert.equal(model,"same-quality-model");assert.equal(opt.max_tokens,600);return upstream;}}},{model:"same-quality-model",stream:true,body:{speechTiming:true,speechPipeline:true}});
 const reader=result.getReader(),dec=new TextDecoder(),enc=new TextEncoder();
 const parse=chunk=>JSON.parse(dec.decode(chunk).trim().slice(6));
 const opening=parse((await reader.read()).value);
 assert.ok(opening.timing.promptBytes>0);
 assert.equal(opening.timing.providerFirstTextMs,undefined);
 controller.enqueue(enc.encode('data: {"response":"First sentence."}\n\n'));
 const first=parse((await reader.read()).value);
 assert.equal(first.response,"First sentence.");
 assert.ok(first.timing.providerFirstTextMs>=first.timing.providerOpenMs);
 assert.ok(first.timing.serverFirstTextMs>=first.timing.providerFirstTextMs);
 controller.enqueue(enc.encode('data: {"response":" Tail."}\n\ndata: [DONE]\n\n'));controller.close();
 assert.deepEqual(parse((await reader.read()).value),{response:" Tail."});
 assert.deepEqual(parse((await reader.read()).value),{speechReady:true});
 assert.match(dec.decode((await reader.read()).value),/\[DONE\]/);
 assert.equal(calls,1);
});

test("V30 timing is opt-in; plain stream protocol remains unchanged",async()=>{
 let measured=0;
 const upstream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"Reply."}\n\ndata: [DONE]\n\n'));c.close();}});
 const text=await new Response(conversationStream(upstream,{format:"ndjson",measureFirstText:()=>{measured++;return {};}})).text();
 assert.deepEqual(text.trim().split("\n").map(JSON.parse),[{delta:"Reply."},{done:true}]);
 assert.equal(measured,0);
});

test("V30 proven-fast neural path overlaps decoder while preserving serial decoder state and exact frame order",async()=>{
 const messages=[];let inDecode=0,max=0,overlap=false,frames=0,arCalls=0;
 const scope={performance,setTimeout,clearTimeout,console:{log(){}},self:{location:{origin:"https://alfred.test"},postMessage(m){messages.push(m)}},mock:{
  async ar(input){if(!input.sequence.dims[1])return {};if(inDecode)overlap=true;arCalls++;return {conditioning:{},eos_logit:{data:[arCalls>=6?0:-10]}};},
  async decode(input){inDecode++;max=Math.max(max,inDecode);await new Promise(r=>setTimeout(r,6));inDecode--;const n=input.latent.dims[1];const data=new Float32Array(n*1920);for(let i=0;i<n;i++)data.fill(++frames,i*1920,(i+1)*1920);return {audio:{data}};}
 }};
 vm.createContext(scope);vm.runInContext(readFileSync("inference-worker.js","utf8"),scope);
 await vm.runInContext(`
  runtime={Tensor:class {constructor(type,data,dims){Object.assign(this,{type,data,dims})}}};
  isGenerating=true;voiceConditioningCache.set("custom",{});bundleMetadata={flow_lm_state_manifest:[],mimi_state_manifest:[]};
  tokenizerProcessor={encodeIds:()=>[1]};textConditionerSession={outputNames:["emb"],run:async()=>({emb:{dims:[1,1,1024],data:new Float32Array(1024)}})};
  flowLmMainSession={run:mock.ar};flowLmFlowSession={run:async()=>({flow_dir:{data:new Float32Array(32)}})};stTensors=[{s:{},t:{}}];
  mimiDecoderSession={outputNames:["audio"],run:mock.decode};runGenerationPipeline("custom",["hello"],0,true,true,false);
 `,scope);
 assert.equal(max,1);assert.equal(overlap,true);assert.equal(inDecode,0);
 assert.deepEqual(messages.filter(x=>x.type==="audio_chunk").flatMap(x=>Array.from(x.data.filter((_,i)=>i%1920===0))),[1,2,3,4,5,6]);
});

test("V30 compact standalone prompt retains specific correction and source safeguards, plus shared persona",()=>{
 const source=readFileSync("worker.js","utf8");
 const text=source.slice(source.indexOf("const PERSONALITY ="),source.indexOf("function json",source.indexOf("const PERSONALITY =")));
 assert.match(text,/BATCOMPUTER_PERSONA/);assert.match(text,/literal dictation/);assert.match(text,/never claim to have heard unprovided audio/);
 assert.match(text,/uncertain speech into a tool action/);assert.match(text,/fixed public feeds/);assert.match(text,/material factual errors/);
 const html=readFileSync("index.html","utf8");
 assert.match(html,/onActivity:\(\)=>\{[\s\S]*?void prewarmVoice\(\);/);
 assert.match(html,/providerFirstTextMs/);
});
