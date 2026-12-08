import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import "../speech-queue.js";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
function player(extra={}){
  const context=vm.createContext({setTimeout,clearTimeout,AbortController,...extra});
  vm.runInContext(html.slice(html.indexOf("async function playStreamingSpeech"),html.indexOf("function resumeVoiceAudio")),context);
  return context;
}
test("speech timeout cancels stalled reads and leaves completed operations alone",async()=>{
  const {voiceDeadline}=player();
  let cancelled=0;
  assert.equal(await voiceDeadline(Promise.resolve(7),()=>cancelled++,1),7);
  await assert.rejects(voiceDeadline(new Promise(()=>{}),()=>cancelled++,5),/stalled/);
  assert.equal(cancelled,1);
});
test("split PCM samples survive packet boundaries and buffers play consecutively",async()=>{
  const audio=new Int16Array(7000);audio[0]=-32768;audio[6999]=16384;
  const bytes=new Uint8Array(audio.buffer),scheduled=[];
  const ctx=player({cloneEpoch:1,cloneContext:{currentTime:0,resume:async()=>{},createBuffer(_,n,rate){
    const data=new Float32Array(n);return {duration:n/rate,data,getChannelData:()=>data};
  }},scheduleSpeech:async(b,t)=>scheduled.push({b,t})});
  const body=new ReadableStream({start(c){for(const chunk of [bytes.slice(0,1),bytes.slice(1,9601),bytes.slice(9601)])c.enqueue(chunk);c.close()}});
  assert.equal(await ctx.playStreamingSpeech({body},1,()=>{}),true);
  assert.equal(scheduled.length,2);
  assert.equal(scheduled[0].b.data[0],-1);
  assert.equal(scheduled[1].b.data.at(-1),0.5);
  assert.equal(scheduled[1].t,scheduled[0].t+scheduled[0].b.duration);
});
test("queued speech keeps context within the current reply",async()=>{
  const seen=[];
  const q=new AlfredSpeechQueue({prepare:async(t,s,p)=>seen.push([t,p]),play:async()=>true});
  await Promise.all([q.enqueue("Hello"),q.enqueue("Kiano","Hello"),q.enqueue("New reply")]);
  assert.deepEqual(seen,[["Hello",""],["Kiano","Hello"],["New reply",""]]);
});
test("ordinary multi-sentence replies use one voice generation",async()=>{
  const calls=[];
  const q=new AlfredSpeechQueue({prepare:async t=>calls.push(t),play:async()=>true});
  const reply="Good evening, Kiano. How was work? I have your notes ready.";
  assert.equal(await q.enqueueReply(reply),true);
  assert.deepEqual(calls,[reply]);
});
test("oversized replies preserve text, voice context and whole Unicode characters",async()=>{
  const calls=[];
  const q=new AlfredSpeechQueue({prepare:async(t,s,p)=>calls.push([t,p]),play:async()=>true});
  const reply="a".repeat(3999)+"🌙"+"b".repeat(4100);
  assert.equal(await q.enqueueReply(reply),true);
  assert.equal(calls.map(([t])=>t).join(""),reply);
  assert.ok(calls.every(([t])=>t.length<=4000 && t.isWellFormed()));
  assert.equal(calls[1][1],calls[0][0].slice(-400));
});
