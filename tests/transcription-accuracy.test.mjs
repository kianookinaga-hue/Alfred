import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLocalRecognizer} from '../auditory-recognizer.mjs';

const source=readFileSync('whisper-trial-worker.js','utf8');
function hearing(first,second,quality='moonshine'){
 const messages=[],calls=[];
 const self={postMessage:m=>messages.push(m),navigator:{}};
 const run=new Function('self','first','second','calls','quality','setTimeout','clearTimeout',source+`
  moonshine=quality==="moonshine";parakeet=quality==="parakeet";
  model=async audio=>{calls.push(["fast",audio]);return {text:first}};
  loadCPU=async()=>{if(second===null)throw Error('checker unavailable');return async audio=>{calls.push(["check",audio]);return {text:second}};};
  return self.onmessage;
 `)(self,first,second,calls,quality,()=>1,()=>{});
 return {calls,async turn(audio){await run({data:{type:'transcribe',audio}});return messages.at(-1);}};
}
const short=()=>{const audio=new Float32Array(32000);audio.fill(.2,6400,16000);return audio;};
const long=()=>new Float32Array(48000).fill(.2);
const wrong="We've got a lot of things to do";

test('short wake hallucination rechecks the same audio and recovers independently heard greeting',async()=>{
 const h=hearing(wrong,'Hey Alfred.');
 const result=await h.turn(short());
 assert.equal(result.text,'Hey Alfred.');
 assert.deepEqual(h.calls.map(x=>x[0]),['fast','check']);
 assert.equal(h.calls[0][1],h.calls[1][1]);
});
test('no blanket text rewrite or acceptance of implausible agreement',async()=>{
 for(const alternate of ['Open BatVision','Send Dana a message']){
  const h=hearing(wrong,alternate);
  assert.equal((await h.turn(short())).type,'uncertain',alternate);
 }
 assert.equal((await hearing(wrong,'Something else').turn(short())).text,'Something else');
 for(const alternate of [wrong,''])assert.equal((await hearing(wrong,alternate).turn(short())).text,'');
 const h=hearing('Send a message to David right now','Hey Alfred');
 // Reject the implausible command, but allow the independently heard safe greeting.
 assert.equal((await h.turn(short())).text,'Hey Alfred');
});
test('normal short greeting and long conversation stay on the quick model',async()=>{
 for(const [first,audio] of [['Hey Alfred',short()],[wrong,long()]]){
  const h=hearing(first,'unrelated');
  assert.equal((await h.turn(audio)).text,first);
  assert.equal(h.calls.length,1);
 }
});
test('empty quick output only recovers an independently recognized safe phrase',async()=>{
 assert.equal((await hearing('[BLANK_AUDIO]','Hi Alfred').turn(short())).text,'Hi Alfred');
 assert.equal((await hearing('','Delete all files').turn(short())).type,'uncertain');
 assert.equal((await hearing('','').turn(short())).text,'');
 assert.equal((await hearing('','How are you doing?').turn(short())).text,'How are you doing?');
});
test('silence, empty and invalid PCM never enter any recognizer',async()=>{
 for(const quality of ['moonshine','parakeet','tiny','base']){
  const h=hearing('Hello','Hello',quality);
  for(const input of [new Float32Array(16000),new Float32Array(16000).fill(NaN),new Float32Array(16000).fill(Infinity),new Float32Array(0)]){
   assert.equal((await h.turn(input)).text,'');
  }
  assert.equal(h.calls.length,0);
 }
});
test('brief audio retains actual wake phrases but rejects unrelated instructions and echoes',()=>{
 const reject=new Function(readFileSync('voice-capture.js','utf8')+';return rejectCapturedSpeech')();
 const gate=reject({brief:true},s=>s==='Hey Alfred!');
 for(const input of ['Hey Alfred','Hi Alfred.','Alfred','Hello Alfred','Stop'])assert.equal(gate(input),false);
 assert.equal(gate('Hey Alfred!'),true);
 assert.equal(gate('Send a message'),true);
});
test('bounded local worker recovery and truthful model status',async()=>{
 const modes=[],statuses=[];
 const r=createLocalRecognizer({quality:'moonshine',onStatus:(...s)=>statuses.push(s),makeWorker:()=>({
  terminate(){},postMessage(m){
   queueMicrotask(()=>{
    if(m.type==='load'){modes.push(m.quality);this.onmessage({data:{type:'ready',quality:m.quality}});}
    else if(modes.at(-1)==='moonshine')this.onerror();
    else this.onmessage({data:{type:'result',text:'Hello Alfred'}});
   });
  }
 })});
 assert.equal(await r.recognize(short()),'Hello Alfred');
 assert.deepEqual(modes,['moonshine','tiny']);
 assert.ok(statuses.some(x=>x.join(':')==='ready:tiny'));
 r.close();
 await assert.rejects(r.recognize(short()),/closed/);
});

test('ordinary talk no longer invokes the checker and a valid project conversation survives disagreement',async()=>{
 const direct=hearing("I want to talk to you","unrelated");
 assert.equal((await direct.turn(long())).text,"I want to talk to you");
 assert.equal(direct.calls.length,1);
 for(const alternate of ["The computer is fine","Send a message",null]){
  const h=hearing("How is the Batcomputer doing?",alternate);
  assert.equal((await h.turn(long())).text,"How is the Batcomputer doing?");
 }
});
test('a short independently heard proper address can recover a misrecognized possessive',async()=>{
 assert.equal((await hearing("Alfred's watch","Hey Alfred.").turn(short())).text,"Hey Alfred.");
});
test('real command disagreements still block operations and never adopt another command',async()=>{
 for(const [first,second] of [
  ["Open BatVision","Open BatNav"],["Delete the note","Delete the file"],
  ["Send a message to Dana","Send a message to David"],["Call David",null]
 ]){
  assert.equal((await hearing(first,second).turn(long())).type,"uncertain");
 }
});
test('low-level speech is retained and amplified, not classified as silence',async()=>{
 const h=hearing("Hello Alfred","other");
 const quiet=new Float32Array(16000).fill(.003);
 assert.equal((await h.turn(quiet)).text,"Hello Alfred");
 assert.ok(h.calls[0][1][0]>.003);
});
test('quiet microphone onset survives the detector and releases a complete turn',()=>{
 const create=new Function(readFileSync('voice-capture.js','utf8')+';return createUtteranceDetector')();
 const detector=create(16000);
 for(let i=0;i<32;i++)detector.push(new Float32Array(512).fill(.0004));
 for(let i=0;i<15;i++)detector.push(Float32Array.from({length:512},(_,j)=>(.0048+.0015*Math.sin(i))*Math.sin(j*.12)));
 let result;
 for(let i=0;i<30&&!result;i++)result=detector.push(new Float32Array(512).fill(.0004));
 assert.ok(result);
 assert.ok(result.some(f=>f.some(x=>Math.abs(x)>.004)));
});
test('silence does not interrupt or prevent the next real utterance',async()=>{
 const {createDuplexEngine}=await import('../duplex-engine.mjs');
 let errors=0,interrupts=0;const routed=[];
 const r=createLocalRecognizer({makeWorker:()=>({
  terminate(){},postMessage(m){queueMicrotask(()=>this.onmessage({data:m.type==="load"?{type:"ready"}:{type:"result",text:m.audio[0]===0?"":"Hey Alfred"}}));}
 })});
 const d=createDuplexEngine({verify:()=>true,recognize:a=>r.recognize(a),route:s=>{routed.push(s);return s;},interrupt:()=>interrupts++,respond:()=>{},onError:()=>errors++});
 d.start();
 assert.equal(await d.submit(new Float32Array(1000)),false);
 assert.equal(await d.submit(new Float32Array(1000).fill(.1)),true);
 assert.deepEqual(routed,["Hey Alfred"]);
 assert.equal(errors,0);
 assert.equal(interrupts,1);
 d.stop();r.close();
});

test("V45.1 exhausted WASM memory is terminal for the capture session",async()=>{
 let workers=0;
 const r=createLocalRecognizer({quality:"parakeet",makeWorker:()=>{workers++;return {terminate(){},postMessage(){queueMicrotask(()=>this.onmessage({data:{type:"error",message:"no available backend found: RangeError: Out of memory"}}))}}}});
 await assert.rejects(r.load(),e=>e.terminal===true);
 await assert.rejects(r.recognize(new Float32Array(1000)),e=>e.terminal===true);
 assert.equal(workers,1);
 r.close();
});
