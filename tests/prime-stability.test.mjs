import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {createDuplexEngine} from "../duplex-engine.mjs";
import {createLocalRecognizer} from "../auditory-recognizer.mjs";
import {sharedConversationContext, recentConversation, recallLastReply} from "../conversation-continuity.js";
import {spokenAnswer} from "../spoken-answer.js";
import "../pocket-voice-core.js";
import "../speech-queue.js";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const tick=()=>new Promise(r=>setImmediate(r));

test("a stalled audio output is canceled and cannot wedge the next speech turn",async()=>{
 const nodes=[];
 const context={currentTime:0,destination:{},createBuffer(_,n,rate){return{duration:n/rate,getChannelData:()=>new Float32Array(n)};},
  createBufferSource(){const node={connect(){},disconnect(){},start(){},stop(){this.stopped=true;}};nodes.push(node);return node;}};
 const player=new AlfredPocketVoice.StreamPlayer(context,{lead:0,playbackGraceMs:5});
 player.push(new Float32Array([.2]));
 await assert.rejects(player.drain(),/Audio output stalled/);
 assert.equal(nodes[0].stopped,true);
 assert.equal(player.nodes.size,0);
 const next=new AlfredPocketVoice.StreamPlayer(context,{lead:0,playbackGraceMs:20});
 next.push(new Float32Array([.1]));nodes.at(-1).onended();
 assert.equal(await next.drain(),true);
});
test("canceled direct requests and playback cannot retain the current turn",async()=>{
 const start=html.indexOf("function awaitVoiceTurn("),end=html.indexOf("async function submitVoiceTurn(",start);
 const c=vm.createContext({});vm.runInContext(html.slice(start,end),c);
 const controller=new AbortController();
 let lateReject;
 const underlying=new Promise((_,reject)=>{lateReject=reject});
 const pending=c.awaitVoiceTurn(underlying,controller.signal);
 controller.abort(new Error("owner interrupted"));
 await assert.rejects(pending,/owner interrupted/);
 lateReject(new Error("late network failure"));await tick();
 assert.equal(await c.awaitVoiceTurn(Promise.resolve("next reply"),new AbortController().signal),"next reply");
 assert.match(html,/await awaitVoiceTurn\(direct \|\| brain\.respond/);
 assert.match(html,/clearTimeout\(timeout\);\s*if \(!isCurrent\(\)\) return;/);
 assert.match(html,/await awaitVoiceTurn\(early\.finish\(speechText\),controller\.signal\)/);
});
test("stale queued audio expires instead of interrupting a newer exchange",async()=>{
 let now=0,release,expired=0;const heard=[],verified=[];
 const engine=createDuplexEngine({clock:()=>now,maxQueueAgeMs:100,verify:x=>{verified.push(x);return x==="first"?new Promise(r=>{release=r}):true},recognize:x=>x,respond:x=>heard.push(x),onExpired:()=>expired++});
 engine.start();const first=engine.submit("first"),old=engine.submit("old queued speech");
 now=101;release(true);
 assert.equal(await first,true);assert.equal(await old,false);
 assert.equal(expired,1);assert.deepEqual(verified,["first"]);
 assert.equal(await engine.submit("fresh"),true);await tick();
 assert.deepEqual(heard,["first","fresh"]);engine.stop();
});
test("Whisper progress does not accidentally complete loading; stale worker messages cannot complete a new request",async()=>{
 const workers=[],progress=[];
 function makeWorker(){const w={commands:[],postMessage(m){this.commands.push(m)},terminate(){this.terminated=true},emit(data){this.onmessage({data})}};workers.push(w);return w;}
 const recognizer=createLocalRecognizer({makeWorker,onProgress:p=>progress.push(p.progress),loadTimeout:1000,recognitionTimeout:1000});
 const loading=recognizer.load();let ready=false;loading.then(()=>{ready=true});
 workers[0].emit({type:"progress",progress:45});workers[0].emit({type:"result",text:"not a load response"});
 await tick();assert.equal(ready,false);assert.deepEqual(progress,[45]);
 workers[0].emit({type:"ready"});await loading;assert.equal(ready,true);
 const job=recognizer.recognize(new Float32Array([.2]));await tick();
 workers[0].emit({type:"ready"});workers[0].emit({type:"result",text:"Alfred, hello."});
 assert.equal(await job,"Alfred, hello.");
 recognizer.close();assert.equal(workers[0].terminated,true);
 const fresh=recognizer.load();workers[0].emit({type:"ready"});
 workers[1].emit({type:"ready"});await fresh;recognizer.close();
});
test("local hearing keeps owner verification and filters only obvious non-speech",()=>{
 assert.match(html,/verify:frames=>verifiedMode\?ownerSpeakerRequest\("turn"/);
 assert.match(html,/if\(!pcm\.hasSpeech\(audio\)\)return ""/);
 assert.match(html,/recognizer\.recognize\(audio\)/);
 assert.match(read("voice-capture.js"),/AbortSignal\.timeout\(action==="enroll"\?25000:12000\)/);
});
test("plain continue resumes a held conversation without repeating Alfred's name",()=>{
 const c=vm.createContext({});vm.runInContext(read("voice-capture.js"),c);
 assert.equal(c.classifyAlfredAddress("Continue.",{holding:true}).action,"resume");
 assert.equal(c.classifyAlfredTurn("Continue.",{holding:true}).action,"resume");
 assert.equal(c.classifyAlfredAddress("Continue.",{holding:false,engaged:false}).action,"ignore");
});
test("other-device memory stays available while exact recall prioritizes current device",()=>{
 const local=[{role:"user",content:"What is my name?"},{role:"assistant",content:"Kiano."}];
 const old=[{role:"user",content:"My bike is called the Drifter."},{role:"assistant",content:"I will remember it."}];
 const shared=[...old,...local];
 const context=sharedConversationContext(shared,local);
 assert.match(context,/Drifter/);assert.doesNotMatch(context,/What is my name/);
 assert.match(context,/active transcript takes precedence/);
 assert.equal(recallLastReply("What did you just say?",recentConversation(shared,local)),"Kiano.");
 assert.equal(sharedConversationContext(local,local),"");
 assert.equal(sharedConversationContext(shared,[]),"");
});
test("local speech drops source footers and Markdown without changing written content",()=>{
 const full="**It will rain**, sir. [1]\nSources: https://example.com";
 assert.equal(spokenAnswer(full),"It will rain, sir.");
 assert.match(full,/Sources:/);
 assert.match(html,/import\("\.\/spoken-answer\.js\?v=1"\)/);
 assert.match(html,/early\.update\(spokenAnswer\(full\)\)/);
 assert.match(html,/notice\(reply\)/);
 assert.match(read(".assetsignore"),/!\/spoken-answer\.js/);
});
test("a failed initial sentence does not cause a disjointed continuation",async()=>{
 const calls=[];
 const speech=new AlfredEarlySpeech(async text=>{calls.push(text);return false;});
 speech.update("Certainly, sir. Here is the rest");
 await tick();
 assert.equal(await speech.finish("Certainly, sir. Here is the rest."),false);
 assert.deepEqual(calls,["Certainly, sir."]);
});
test("addressed memory commands save literal facts, avoid duplicates and recall without reading identifiers",()=>{
 const start=html.indexOf("  function localCommand(text)"),end=html.indexOf("  function getContext()",start);
 const c=vm.createContext({memory:{facts:[],history:[]},saveMemory:()=>{},Date,window:{}});
 vm.runInContext(html.slice(start,end),c);
 assert.match(c.localCommand("Alfred, remember my bike is called the Drifter."),/saved that on this device/);
 c.localCommand("remember MY BIKE IS CALLED THE DRIFTER");
 assert.equal(c.memory.facts.length,1);
 assert.equal(c.localCommand("Alfred, what do you remember?"),"my bike is called the Drifter.");
 assert.match(c.localCommand("Alfred, remember."),/What would you like me to remember/);
});
