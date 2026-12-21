import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import "../pocket-voice-core.js";
import {readReply,SentenceStream,playbackMode} from "../research/voice-preview/public/preview-flow.mjs";
const {StreamPlayer}=globalThis.AlfredPocketVoice;
test("clarity path uses presence EQ instead of heavy compression without altering PCM",()=>{
 const filters=[], gains=[],ctx={destination:{},currentTime:0,createBiquadFilter(){const node={frequency:{},gain:{},Q:{},connect(){},disconnect(){}};filters.push(node);return node;},createGain(){const node={gain:{},connect(){},disconnect(){}};gains.push(node);return node;},createDynamicsCompressor(){throw Error("legacy compression should not run")}};
 const p=new StreamPlayer(ctx,{clarity:true});assert.equal(p.destination(),filters[0]);assert.deepEqual(filters.map(f=>f.type),["highpass","lowshelf","highshelf"]);assert.equal(filters[0].frequency.value,75);assert.equal(filters[1].gain.value,-2.5);assert.equal(filters[2].gain.value,3);assert.equal(gains[0].gain.value,.88);assert.equal(p.tempo,1);p.cancel();
});
const capture=readFileSync(new URL("../voice-capture.js",import.meta.url),"utf8");
function detect(snappy,voicedFrames){const context=vm.createContext({});vm.runInContext(capture,context);const d=context.createUtteranceDetector(16000,{snappy});const speech=new Float32Array(320).fill(.05),quiet=new Float32Array(320);for(let i=0;i<voicedFrames;i++)d.push(speech);let n=0,out;while(!out&&n<50){out=d.push(quiet);n++;}assert.ok(out);assert.ok(out.filter(f=>f[0]>.01).length>=voicedFrames);return n*20;}
test("snappy endpoints preserve speech and reduce short and long silence",()=>{const a=detect(false,20),b=detect(true,20),c=detect(false,100),d=detect(true,100);console.log({oldShort:a,newShort:b,oldLong:c,newLong:d});assert.ok(a-b>=160);assert.ok(c-d>=120);});
const worker=readFileSync(new URL("../inference-worker.js",import.meta.url),"utf8");
function threadCount(search,isolated,ua){const context=vm.createContext({self:{location:{origin:"https://preview.test",search},crossOriginIsolated:isolated,postMessage(){}},navigator:{userAgent:ua,hardwareConcurrency:8}});vm.runInContext(worker,context);return vm.runInContext("voiceThreadCount()",context);}
test("fast preview uses bounded threads only when isolated; safe fallback and production unchanged",()=>{assert.equal(threadCount("?previewFast=1",true,"iPhone"),2);assert.equal(threadCount("?previewFast=1",true,"Chrome"),4);assert.equal(threadCount("?previewFast=1",false,"iPhone"),1);assert.equal(threadCount("?previewSafe=1",true,"Chrome"),1);assert.equal(threadCount("",true,"iPhone"),1);});
test("fragmented SSE preserves every token and commits the first complete sentence",async()=>{
 const enc=new TextEncoder(),chunks=['data: {"response":"Good evening, Kiano."}\n','\ndata: {"response":" I can help."}\n\n','data: [DONE]\n\n'];const sentences=[];const s=new SentenceStream(v=>sentences.push(v));
 const stream=new ReadableStream({start(c){for(const ch of chunks){const bytes=enc.encode(ch);c.enqueue(bytes.slice(0,4));c.enqueue(bytes.slice(4));}c.close();}});
 const full=await readReply(new Response(stream,{headers:{"Content-Type":"text/event-stream"}}),t=>s.update(t));assert.equal(sentences[0],"Good evening, Kiano.");s.finish(full);assert.equal(sentences.join(" "),full);
});
test("no sentence emitted before punctuation or after an abbreviation",()=>{const out=[],s=new SentenceStream(x=>out.push(x));s.update("I consulted Dr. ");assert.equal(out.length,0);s.update("I consulted Dr. Wilson. ");assert.deepEqual(out,["I consulted Dr. Wilson."]);s.finish("I consulted Dr. Wilson. It is settled.");assert.deepEqual(out,["I consulted Dr. Wilson.","It is settled."]);});
test("audio mode uses supported session when present, tolerates missing API",()=>{const session={type:"auto"};playbackMode(session,"playback");assert.equal(session.type,"playback");playbackMode(session,"play-and-record");assert.equal(session.type,"play-and-record");assert.doesNotThrow(()=>playbackMode(undefined,"playback"));});
