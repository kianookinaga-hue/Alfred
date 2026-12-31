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
  loadCPU=async()=>async audio=>{calls.push(["check",audio]);return {text:second}};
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
 for(const alternate of ['Open BatVision','Send Dana a message','Something else',wrong,'']){
  const h=hearing(wrong,alternate);
  assert.equal((await h.turn(short())).type,'uncertain',alternate);
 }
 const h=hearing('Send a message to David right now','Hey Alfred');
 assert.equal((await h.turn(short())).type,'uncertain');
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
 assert.equal((await hearing('','').turn(short())).type,'uncertain');
});
test('silence, empty and invalid PCM never enter any recognizer',async()=>{
 for(const quality of ['moonshine','parakeet','tiny','base']){
  const h=hearing('Hello','Hello',quality);
  for(const input of [new Float32Array(16000),new Float32Array(16000).fill(NaN),new Float32Array(16000).fill(Infinity),new Float32Array(0)]){
   assert.equal((await h.turn(input)).type,'uncertain');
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
