import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {mossSpeech} from "../moss-speech.js";
import "../pocket-voice-core.js";
const P=globalThis.AlfredPocketVoice;
const PROFILE="a".repeat(64),TOKEN="t".repeat(32);
const env={DIAGNOSTIC_KEY:"test-key",ALFRED_MOSS_URL:"https://private-moss.example",ALFRED_MOSS_TOKEN:TOKEN,ALFRED_MOSS_HOST_TOKEN:"hosting-secret"};
const headers={"Content-Type":"application/octet-stream","X-PCM-Format":"s16le","X-Sample-Rate":"48000","X-Channels":"1","X-Alfred-Voice-Profile":PROFILE};
const request=(path="/api/moss/speech",body={text:"Good evening, sir."},extra={})=>new Request("https://alfred.test"+path,{method:"POST",headers:{"Origin":"https://alfred.test","Authorization":"Bearer test-key","Content-Type":"application/json",...extra},body:JSON.stringify(body)});
function fakeNetwork(responseFactory){
 const fetcher=async(url,init)=>{assert.equal(url,"https://private-moss.example/speech");assert.equal(init.headers["X-Alfred-Voice-Token"],TOKEN);assert.equal(init.headers.Authorization,"Bearer hosting-secret");assert.equal(init.redirect,"error");assert.deepEqual(JSON.parse(init.body),{text:"Good evening, sir."});return responseFactory();};
 return fetcher;
}
test("permission and request-size failures make zero upstream connections",async()=>{
 let calls=0;const fetcher=async()=>{calls++;return new Response()};
 for(const [r,e,status] of [
  [request("/api/moss/speech",{text:"hello"},{Authorization:"wrong"}),env,401],
  [request("/api/moss/speech",{text:"hello"},{Origin:"https://elsewhere.test"}),env,403],
  [request(),{...env,ALFRED_MOSS_URL:"http://private-moss.example"},503],
  [request("/api/moss/speech",{text:"x".repeat(5000)}),env,413],
  [request("/api/moss/speech",{text:"x".repeat(610)}),env,400],
  [request(),{DIAGNOSTIC_KEY:"test-key"},503]
 ])assert.equal((await mossSpeech(r,e,{fetcher})).status,status);
 assert.equal(calls,0);
});
test("bridge passes streaming PCM and identity without buffering or exposing credentials",async()=>{
 let stream;const upstream=new ReadableStream({start(c){stream=c;c.enqueue(Uint8Array.from([0,64]));}});
 const r=await mossSpeech(request(),env,{fetcher:fakeNetwork(()=>new Response(upstream,{headers}))});
 assert.equal(r.status,200);assert.equal(r.headers.get("Content-Type"),"audio/pcm");assert.equal(r.headers.get("X-Alfred-Voice-Profile"),PROFILE);
 assert.equal(r.headers.has("Authorization"),false);assert.equal(r.headers.has("X-Alfred-Voice-Token"),false);
 const reader=r.body.getReader();const first=await reader.read();assert.deepEqual([...first.value],[0,64]);assert.equal(first.done,false);
 stream.enqueue(Uint8Array.from([0,192]));stream.close();assert.deepEqual([...(await reader.read()).value],[0,192]);assert.equal((await reader.read()).done,true);
});
test("bridge rejects wrong PCM, redirects, and unavailable engines without fallback",async()=>{
 const no=await mossSpeech(request(),env,{fetcher:fakeNetwork(()=>new Response("wrong",{headers:{...headers,"X-Sample-Rate":"24000"}}))});
 assert.equal(no.status,502);
 const busy=await mossSpeech(request(),env,{fetcher:fakeNetwork(()=>new Response("busy",{status:503}))});assert.equal(busy.status,503);
 const redirect=await mossSpeech(request(),env,{fetcher:async()=>{throw Error("redirect")}});assert.equal(redirect.status,503);
});
test("readiness verifies authenticated model identity",async()=>{
 const r=await mossSpeech(request("/api/moss/status",{}),env,{fetcher:async(url,init)=>{
  assert.equal(url,"https://private-moss.example/health");assert.equal(init.method,"GET");assert.equal(init.headers["X-Alfred-Voice-Token"],TOKEN);
  return Response.json({ready:true,model:"MOSS-TTS-Nano-ONNX",sample_rate:48000,profile:PROFILE});
 }});
 assert.deepEqual(await r.json(),{ready:true,profile:PROFILE,model:"MOSS-TTS-Nano-ONNX",sampleRate:48000});
});
test("PCM decoder preserves signed samples across odd network chunks and rejects final partial sample",()=>{
 const d=new P.PCM16Decoder();
 assert.deepEqual([...d.push(Uint8Array.from([0]))],[]);
 assert.deepEqual([...d.push(Uint8Array.from([64,0,192,255]))],[.5,-.5]);
 assert.deepEqual([...d.push(Uint8Array.from([127]))],[32767/32768]);d.finish();
 d.push(Uint8Array.from([1]));assert.throws(()=>d.finish(),/Truncated/);
});
const browserResponse=(body,patch={})=>new Response(body,{headers:{...headers,"Content-Type":"audio/pcm",...patch}});
test("client emits samples before the stream completes and uses the approved profile",async()=>{
 let out,first;const firstChunk=new Promise(r=>{first=r});
 const source=new ReadableStream({start(c){out=c;c.enqueue(Uint8Array.from([0,64]));}});
 const engine=new P.MossEngine({fetcher:async()=>browserResponse(source)});
 const seen=[];let completed=false;
 const done=engine.generate("Good evening, sir.",pcm=>{seen.push(...pcm);first();},PROFILE).then(x=>{completed=true;return x});
 await firstChunk;assert.equal(completed,false);assert.deepEqual(seen,[.5]);
 out.enqueue(Uint8Array.from([0]));out.enqueue(Uint8Array.from([192]));out.close();
 const result=await done;assert.equal(result.ok,true);assert.equal(result.audioSeconds,2/48000);assert.equal(result.profile,PROFILE);assert.deepEqual(seen,[.5,-.5]);
});
test("client rejects unexpected voice identity before playing any samples",async()=>{
 const engine=new P.MossEngine({fetcher:async()=>browserResponse(Uint8Array.from([0,64]),{"X-Alfred-Voice-Profile":"b".repeat(64)})});
 await assert.rejects(engine.generate("Good evening, sir.",()=>assert.fail("unexpected audio"),PROFILE),/profile has changed/);
});
test("cancel stops a stalled reader; no stale samples enter the next turn",async()=>{
 let source,first;const ready=new Promise(r=>{first=r});
 const engine=new P.MossEngine({fetcher:async()=>browserResponse(new ReadableStream({start(c){source=c;c.enqueue(Uint8Array.from([0,64]));}}))});
 const seen=[];const p=engine.generate("Good evening, sir.",x=>{seen.push(...x);first();},PROFILE);
 await ready;engine.cancel();assert.equal((await p).ok,false);assert.deepEqual(seen,[.5]);
});
test("native 48 kHz scheduling preserves duration and does not accelerate the voice",()=>{
 const nodes=[];const c={currentTime:0,destination:{},createBuffer(_,n,rate){return {n,rate,duration:n/rate,getChannelData:()=>new Float32Array(n)}},createBufferSource(){const n={connect(){},disconnect(){},start(when){this.when=when},stop(){}};nodes.push(n);return n;}};
 const player=new P.StreamPlayer(c,{rate:48000,tempo:1.1,prebuffer:0});
 player.push(new Float32Array(4800));player.push(new Float32Array(4800));
 assert.equal(nodes[0].buffer.rate,48000);assert.equal(nodes[0].buffer.n,4800);assert.ok(Math.abs(nodes[1].when-nodes[0].when-.1)<1e-9);player.cancel();
});
test("dedicated selection in actual UI is opt-in and does not load local model",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const selector=html.slice(html.indexOf("function selectedMossProfile()"),html.indexOf("const remoteMode"));
 const data=new Map();const scope={localStorage:{getItem:k=>data.get(k)??null}};
 vm.createContext(scope);vm.runInContext(selector,scope);
 assert.equal(scope.currentVoiceProvider(),"local");data.set("alfred-speech-provider","moss");assert.equal(scope.currentVoiceProvider(),"local");data.set("alfred-moss-approved-profile",PROFILE);assert.equal(scope.currentVoiceProvider(),"moss");
 assert.match(html,/if\(currentVoiceProvider\(\)!=="moss"\)return warmOriginalVoice/);
 assert.match(html,/dedicated\?await mossEngine.generate/);
 assert.match(html,/mossEngine.cancel\(\)/);
 assert.match(html,/id="approve-moss-voice" hidden/);
 const worker=await readFile(new URL("../worker.js",import.meta.url),"utf8");assert.match(worker,/return mossSpeech\(request, env\)/);assert.match(worker,/const denied = await ownerGate/);
});
