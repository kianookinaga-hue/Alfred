import test from "node:test";
import assert from "node:assert/strict";
import {independentDefinition,runAlfredConversation} from "../brain.js";
test("V50 exact educational requests exclude unrelated telemetry, not memory, persona or quality model",async()=>{
 const reads=[],prompts=[],models=[];let notifications=0;
 const memory={async get(k){reads.push(k);return k==="alfred-profile-v2"?{version:2,facts:["I prefer concise explanations"]}:null;},async put(){}};
 const env={MEMORY:memory,AI:{run:async(model,opt)=>{models.push(model);prompts.push(opt);return new Response('data: {"response":"Gravity attracts matter."}\n\ndata: [DONE]\n\n').body;}},PUSH_CENTER:{idFromName:()=>1,get:()=>({fetch:async()=>{notifications++;return Response.json({history:{version:1,records:[]}})}})}};
 const run=async message=>new Response(await runAlfredConversation(message,env,{stream:true,body:{speechTiming:true,history:[{role:"user",content:"Prior conversation"}]},model:"same-quality-model",authorizedEpoch:0,extraContext:async()=>"Full duty context fixture"})).text();
 assert.equal(independentDefinition("Alfred, explain gravity"),true);
 for(const q of ["explain my gravity project","explain gravity and read my tasks","what is the latest research on gravity","what did you mean by gravity","explain the system","what is a black hole in my notes"])assert.equal(independentDefinition(q),false,q);
 await run("Explain gravity");const smallReads=reads.length;assert.equal(notifications,0);
 assert.equal(models[0],"same-quality-model");assert.equal(prompts[0].max_tokens,600);assert.match(prompts[0].messages[0].content,/I prefer concise explanations/);assert.ok(prompts[0].messages.some(x=>x.content==="Prior conversation"));assert.doesNotMatch(prompts[0].messages[0].content,/Full duty context fixture/);
 reads.length=0;await run("Explain my gravity project");assert.equal(notifications,1);assert.ok(reads.length>smallReads);assert.match(prompts[1].messages[0].content,/Full duty context fixture/);assert.equal(models[1],models[0]);
});

test("V50 local draft uses exact accepted text and current revision, with no speculative network",async()=>{
 const {readFileSync}=await import("node:fs"),vm=await import("node:vm");
 const html=readFileSync("index.html","utf8"),start=html.indexOf("let preparedVoicePayload=null"),end=html.indexOf("function saveMemory()",start);
 const c={memory:{history:[],facts:[]}};
 vm.runInNewContext(readFileSync("speech-queue.js","utf8"),c);
 vm.runInNewContext(html.slice(start,end)+'\n globalThis.check=(text)=>{const prepared=prepareVoicePayload(),draft=preparedVoiceDraft;return draft?.message===text&&draft.prepared===prepared?draft.body:null};globalThis.revise=()=>{preparedVoicePayload=null;clearVoiceDraft()};',c);
 c.prepareVoiceDraft("Explain gravity");
 assert.equal(JSON.parse(c.check("Explain gravity")).message,"Explain gravity");assert.equal(c.check("Explain gravity and my tasks"),null);
 c.revise();assert.equal(c.check("Explain gravity"),null);
});
