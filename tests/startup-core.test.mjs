import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {webcrypto} from "node:crypto";
import {collectCognitiveContext} from "../cognitive-context.js";
import "../pocket-voice-core.js";
const P=globalThis.AlfredPocketVoice;
const text=await readFile(new URL("../inference-worker.js",import.meta.url),"utf8");
const reference=()=>({digest:"a".repeat(64),pcm:new Float32Array(24000).fill(.1)});
class FakeWorker{
 messages=[];
 postMessage(m){this.messages.push(m)}
 emit(type,extras={}){this.onmessage({data:{type,...extras}})}
 terminate(){}
}
async function workerScope(){
 const scope={self:{location:{origin:"https://alfred.test"},postMessage(){},crypto:webcrypto},console:{log(){},warn(){}},TextEncoder,Uint8Array,Float32Array,ArrayBuffer,Date,setTimeout,clearTimeout};
 vm.createContext(scope);vm.runInContext(text,scope);
 vm.runInContext('bundleMetadata={version:1};currentConditioningDim=2;',scope);
 let encoded=0,conditioned=0,record=null;
 scope.encodeVoiceAudio=async()=>{encoded++;return {shape:[1,2,2],data:new Float32Array([.1,.2,.3,.4])}};
 scope.ensureCustomVoiceCached=async()=>{conditioned++;};
 const io=async(mode,value)=>{if(mode==="read")return record;if(mode==="clear")record=null;if(mode==="write")record=structuredClone(value);return true};
 return {scope,io,stats:()=>({encoded,conditioned}),record:()=>record};
}
test("cold and repeat startup use the exact reference; second opening skips encode",async()=>{
 const f=await workerScope(),audio=reference().pcm;
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,f.io),false);
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,f.io),true);
 assert.deepEqual(f.stats(),{encoded:1,conditioned:2});
 assert.equal(f.record().embedding.data.length,4);
 assert.equal(Object.hasOwn(f.record(),"audio"),false);
 console.log("cold startup encoder calls=1; cached startup encoder calls=0");
});
test("different PCM or bundle metadata invalidates the cached reference",async()=>{
 const f=await workerScope(),audio=reference().pcm;
 await f.scope.restoreVoiceConditioning(audio,true,f.io);
 const changed=audio.slice();changed[7]=.3;
 assert.equal(await f.scope.restoreVoiceConditioning(changed,true,f.io),false);
 vm.runInContext('bundleMetadata={version:2};',f.scope);
 assert.equal(await f.scope.restoreVoiceConditioning(changed,true,f.io),false);
 assert.equal(f.stats().encoded,3);
});
test("corrupt conditioning checksum and shape both fall back to the encoder",async()=>{
 const f=await workerScope(),audio=reference().pcm;
 await f.scope.restoreVoiceConditioning(audio,true,f.io);
 f.record().embedding.data[0]=.9;
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,f.io),false);
 f.record().embedding.shape[1]=9;
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,f.io),false);
 assert.equal(f.stats().encoded,3);
});
test("unavailable storage, disabled cache, or rejected cached model state never prevents original encoding",async()=>{
 const f=await workerScope(),audio=reference().pcm;
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,async()=>{throw Error("blocked")}),false);
 await f.scope.restoreVoiceConditioning(audio,true,f.io);
 assert.equal(await f.scope.restoreVoiceConditioning(audio,false,f.io),false);
 let first=true;f.scope.ensureCustomVoiceCached=async()=>{if(first){first=false;throw Error("invalid cached state")}};
 assert.equal(await f.scope.restoreVoiceConditioning(audio,true,f.io),false);
 assert.equal(f.stats().encoded,4);
});
test("model startup is single-flight and independently overlaps reference retrieval; voice cannot generate before conditioning",async()=>{
 const worker=new FakeWorker(),engine=new P.PocketEngine({makeWorker:()=>worker,timeout:1000});
 const a=engine.prepare(),b=engine.prepare();assert.equal(a,b);
 await assert.rejects(engine.generate("hello",()=>{}),/not ready/);
 const warm=engine.warm(reference());assert.equal(worker.messages.length,1);assert.equal(worker.messages[0].type,"load");
 worker.emit("loaded");await a;
 await Promise.resolve();
 assert.equal(worker.messages[1].type,"encode_voice");
 assert.equal(worker.messages[1].data.cacheReference,true);
 await assert.rejects(engine.generate("hello",()=>{}),/not ready/);
 worker.emit("voice_encoded",{cached:true});await warm;
 assert.equal(engine.startupMetrics.cached,true);assert.equal(engine.readyDigest,reference().digest);
 assert.equal(worker.messages.filter(m=>m.type==="load").length,1);
});
test("context coordinator starts independent necessary and optional reads in the same wave",async()=>{
 const calls=[],resolvers={};
 const read=name=>()=>new Promise(r=>{calls.push(name);resolvers[name]=r});
 const task=collectCognitiveContext({memory:{read:read("memory"),required:true},desktop:{read:read("desktop")},duties:{read:read("duties")}});
 await Promise.resolve();await Promise.resolve();
 assert.deepEqual(calls,["memory","desktop","duties"]);
 resolvers.desktop("connected");resolvers.duties("verified");resolvers.memory(["history"]);
 const result=await task;assert.deepEqual(result.values,{memory:["history"],desktop:"connected",duties:"verified"});assert.equal(result.evidence,"");
});
test("optional stale or unavailable observations cannot freeze the conversation",async()=>{
 const result=await collectCognitiveContext({history:{read:async()=>["prior"],required:true},desktop:{read:()=>new Promise(()=>{}),timeoutMs:5,fallback:"unknown"},duties:{read:async()=>{throw Error("unavailable")}}});
 assert.deepEqual(result.values,{history:["prior"],desktop:"unknown",duties:null});
 assert.deepEqual(result.missing,["desktop","duties"]);assert.match(result.evidence,/Do not imply these were verified/);
});
test("required memory failures fail closed instead of allowing empty-history replacement",async()=>{
 await assert.rejects(collectCognitiveContext({history:{read:async()=>{throw Error("storage failed")},required:true}}),/Required context unavailable: history/);
});
test("actual chat route uses the new read-only broker and keeps existing integration and security routes",async()=>{
 const source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
 assert.match(source,/const gathered=await collectCognitiveContext\(/);
 assert.match(source,/shared:\{read:.*required:true/);
 assert.match(source,/priorFacts:\{read:.*required:true/);
 assert.match(source,/desktop:\{read:\(\)=>desktopConnectionContext\(env\)/);
 assert.match(source,/desktopContext=desktop\+duty\+gathered.evidence/);
 assert.match(source,/if\(toolResult\?\.handled\)/);
 assert.match(source,/incidentDenied/);
});
