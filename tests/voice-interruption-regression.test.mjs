import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const capture=readFileSync(new URL("../voice-capture.js",import.meta.url),"utf8");
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function brainHarness(){
  const fetches=[];
  const ctx=vm.createContext({
    AbortController,AbortSignal,DOMException,setTimeout,clearTimeout,
    localStorage:{getItem:()=>null,setItem:()=>{}},
    getAccessKey:()=>"test",window:{},console,
    fetch:(_url,options)=>new Promise(resolve=>fetches.push({resolve,options}))
  });
  const begin=html.indexOf('(() => {\n\n  const KEY = "wayne-alfred-memory-v1";');
  const end=html.indexOf("</script>",begin);
  assert.ok(begin>=0&&end>begin);
  vm.runInContext(html.slice(begin,end),ctx);
  return {brain:ctx.window.WayneBrain,fetches};
}
const reply=content=>({ok:true,headers:new Headers(),json:async()=>({reply:content})});
test("a canceled request no longer blocks its replacement and cannot write stale client history",async()=>{
  const {brain,fetches}=brainHarness();
  const original=new AbortController(),replacement=new AbortController();
  const old=brain.respond("Tell me a story",false,original.signal);
  const oldRejected=assert.rejects(old,{name:"AbortError"});
  assert.equal(fetches.length,1);
  original.abort();
  const next=brain.respond("Actually, tell me a joke",false,replacement.signal);
  assert.equal(fetches.length,2);
  fetches[0].resolve(reply("Discard this older answer"));
  await oldRejected;
  assert.equal(await brain.respond("An unrelated concurrent request",false),"One moment, sir.");
  fetches[1].resolve(reply("The replacement answer"));
  assert.equal(await next,"The replacement answer");
  assert.deepEqual(Array.from(brain.getHistory(),item=>item.content),["Actually, tell me a joke","The replacement answer"]);
});
test("a request canceled before it starts never fetches or modifies memory",async()=>{
  const {brain,fetches}=brainHarness();
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(brain.respond("remember an obsolete detail",false,controller.signal),{name:"AbortError"});
  assert.equal(fetches.length,0);
  assert.equal(brain.getMemory().length,0);
});
test("capture-time echo protection survives a delayed verified transcript",async()=>{
  const ctx=vm.createContext({performance:{now:()=>5000}});
  vm.runInContext(capture,ctx);
  const begin=html.indexOf("function handleAlfredTranscript(id,text) {");
  const end=html.indexOf("async function submitVoiceTurn",begin);
  vm.runInContext(html.slice(begin,end),ctx);
  const calls=[];
  Object.assign(ctx,{active:true,session:1,turn:0,processing:false,speaking:false,holding:false,voiceFocusMode:false,latestSpeech:"A later spoken phrase.",lastPlaybackFrame:1000,lastTranscript:"",lastTranscriptAt:0,fastSpeechQueue:{running:false,items:[]},submitVoiceTurn:(_id,read,endedAt)=>read().then(text=>calls.push([text,endedAt]))});
  const recorded={endedAt:1100,playback:true,spoken:["Here is what I said earlier."]};
  ctx.handleAlfredTranscript(1,"Here is what I said earlier.",true,recorded);
  ctx.handleAlfredTranscript(1,"Actually, tell me something else.",true,recorded);
  await settle();
  assert.deepEqual(calls,[["Actually, tell me something else.",1100]]);
});
test("voice timing tracks only the first scheduled buffer per current turn and never stores transcripts",()=>{
  let now=1000;
  const ctx=vm.createContext({});
  vm.runInContext(capture,ctx);
  const metrics=ctx.createAlfredVoiceMetrics(()=>now,2);
  const first=metrics.start(800);
  now=1150;metrics.firstAudio(first);
  now=1200;metrics.firstAudio(first);
  metrics.finish(first);
  const interrupted=metrics.start();
  now=1300;const second=metrics.start(1250);
  now=1350;metrics.firstAudio(interrupted);
  metrics.finish(interrupted);
  now=1450;metrics.firstAudio(second);
  assert.deepEqual(JSON.parse(JSON.stringify(metrics.snapshot())),{
    samples:2,firstScheduledAudioMs:{median:150,p95:150},
    detectedEndToTranscriptMs:{samples:2,median:50}
  });
  assert.match(metrics.describe(),/local timings, not an audible playback test/);
});
test("all inline scripts parse",()=>{
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    if(/\bsrc=/.test(match[1])||/type=["']application\//.test(match[1]))continue;
    if(match[2].trim())new vm.Script(match[2]);
  }
});
