import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createAdaptiveRecognizer} from "../auditory-recognizer.mjs";
import {prepareFastHearing} from "../fast-hearing-core.mjs";
const pcm=new Float32Array(16000);
function engine(log,name,{failLoad=false,failSpeech=false,text="Hello."}={}){
 return {async load(){log.push(name+":load");if(failLoad)throw Error("load failed");},
 close(){log.push(name+":close");},
 async recognize(audio){assert.equal(audio,pcm);log.push(name+":speech");if(failSpeech)throw Error("speech failed");return text;}};
}
test("fast local path uses one engine and no fallback for blank audio",async()=>{
 const log=[],r=createAdaptiveRecognizer({makeFast:()=>engine(log,"fast",{text:""}),makeWhisper:()=>engine(log,"whisper")});
 await r.load();assert.equal(await r.recognize(pcm),"");assert.deepEqual(log,["fast:load","fast:speech"]);r.close();
});
test("failed fast model load terminates it before Whisper fallback",async()=>{
 const log=[],r=createAdaptiveRecognizer({makeFast:()=>engine(log,"fast",{failLoad:true}),makeWhisper:()=>engine(log,"whisper")});
 await r.load();assert.equal(await r.recognize(pcm),"Hello.");assert.deepEqual(log,["fast:load","fast:close","whisper:load","whisper:speech"]);r.close();
});
test("failed decoding retries the same PCM only once and keeps original recognizer",async()=>{
 const log=[],r=createAdaptiveRecognizer({makeFast:()=>engine(log,"fast",{failSpeech:true}),makeWhisper:()=>engine(log,"whisper")});
 await r.recognize(pcm);await r.recognize(pcm);
 assert.deepEqual(log,["fast:load","fast:speech","fast:close","whisper:load","whisper:speech","whisper:speech"]);r.close();
});
test("closing during model preparation cannot start fallback or publish text",async()=>{
 let fail;let fallback=0;
 const r=createAdaptiveRecognizer({makeFast:()=>({load:()=>new Promise((_,reject)=>{fail=reject;}),close(){fail(Error("closed"));}}),makeWhisper:()=>{fallback++;throw Error("unexpected");}});
 const task=r.load();r.close();await assert.rejects(task,/closed/);assert.equal(fallback,0);
});
test("existing-model mode has zero fast model downloads",async()=>{
 const log=[],r=createAdaptiveRecognizer({mode:"whisper",makeFast:()=>{throw Error("unexpected fast download");},makeWhisper:()=>engine(log,"whisper")});
 await r.load();await r.recognize(pcm);assert.deepEqual(log,["whisper:load","whisper:speech"]);r.close();
});
test("Moonshine processor compatibility and synthetic startup probe",async()=>{
 const env={backends:{onnx:{wasm:{}}}},calls=[];
 const tokenizer={};
 const candidate=Object.assign(async(audio,options)=>{calls.push(audio.length);assert.equal(options.do_sample,false);assert.equal(candidate.processor.tokenizer,tokenizer);return {text:audio===pcm?"Hello.":""};},{processor:{},tokenizer});
 const recognize=await prepareFastHearing(async(task,model,options)=>{assert.equal(task,"automatic-speech-recognition");assert.equal(model,"onnx-community/moonshine-tiny-ONNX");assert.equal(options.dtype,"q8");return candidate;},env);
 assert.equal(await recognize(pcm),"Hello.");assert.deepEqual(calls,[16000,16000]);assert.equal(env.backends.onnx.wasm.numThreads,1);
});
test("cold fast path is opt-in; timing persists independently; voice pause is reduced only for original custom low latency",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const worker=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
 assert.match(html,/mode:localStorage.getItem\("alfred-hearing-mode"\)==="auto"\?"auto":"whisper"/);
 assert.match(html,/const hearingPreparation=\(async\(\)=>/);
 assert.match(html,/el\("voice-timings"\).textContent="Hearing /);
 assert.match(worker,/LOW_LATENCY_CUSTOM_GAP_SEC = 0.18/);
 assert.match(worker,/lowLatency && voiceName === "custom" \? LOW_LATENCY_CUSTOM_GAP_SEC : CHUNK_GAP_SEC/);
});
test("cold voice conversation avoids catalog when preferred model responds; absent model triggers catalog once",async()=>{
 const original=globalThis.fetch;
 const opts={messages:[{role:"user",content:"Tell me something encouraging."}],stream:true,interactiveVoice:true,max_tokens:180,temperature:.2};
 const reply=()=>new Response('data: {"candidates":[{"content":{"parts":[{"text":"Ready."}]}}]}\n\n',{headers:{"Content-Type":"text/event-stream"}});
 try{
  let calls=[];globalThis.fetch=async url=>{calls.push(String(url));return reply();};
  const a=await import("../conversation-model.js?cold=success");
  await new Response(await a.runConversation({GEMINI_API_KEY:"synthetic"},"unused",opts)).text();
  assert.equal(calls.length,1);assert.match(calls[0],/gemini-3.5-flash-lite:streamGenerateContent/);
  calls=[];globalThis.fetch=async url=>{
   calls.push(String(url));if(calls.length===1)return new Response("",{status:404});
   if(calls.length===2)return Response.json({models:[{name:"models/gemini-fallback-flash",supportedGenerationMethods:["generateContent"]}]});
   return reply();
  };
  const b=await import("../conversation-model.js?cold=missing");
  assert.match(await new Response(await b.runConversation({GEMINI_API_KEY:"synthetic"},"unused",opts)).text(),/Ready/);
  assert.equal(calls.length,3);assert.match(calls[1],/models\?pageSize/);
  assert.match(calls[2],/gemini-fallback-flash:streamGenerateContent/);
 }finally{globalThis.fetch=original;}
});
