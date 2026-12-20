import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../inference-worker.js',import.meta.url),'utf8');
const models=['text_conditioner','flow_lm_main','flow_lm_flow','mimi_decoder'];
const cold={ort:900,'Bundle metadata':450,text_conditioner:650,flow_lm_main:1200,flow_lm_flow:450,mimi_decoder:800,Tokenizer:300,'Voice conditioning data':200};
const warm={ort:150,'Bundle metadata':10,text_conditioner:30,flow_lm_main:30,flow_lm_flow:20,mimi_decoder:30,Tokenizer:10,'Voice conditioning data':5};
const compile=[250,600,250,450];
async function runTrace(delays,{fail=null,initialLoad=true,bos=true}={}){
 let clock=0, queue=[], events=[], compiling=0,peak=0;
 const schedule=(name,ms,action=()=>{})=>{events.push({name,phase:'start',at:clock});return new Promise((resolve,reject)=>queue.push({at:clock+ms,run(){events.push({name,phase:'end',at:clock});try{resolve(action())}catch(e){reject(e)}}}));};
 const metadata={flow_lm_state_manifest:[],mimi_state_manifest:[],tokenizer_file:'tokenizer.model',...(bos?{bos_before_voice_file:'bos.npy'}:{})};
 const scope={self:{location:{origin:'https://alfred.test'},postMessage:e=>events.push({name:e.type,phase:'emit',at:clock}),SentencePieceProcessor:class{async loadFromArrayBuffer(){}}},console:{log(){},warn(){}},navigator:{userAgent:'iPhone Safari',platform:'iPhone'},Uint8Array,Float32Array,ArrayBuffer,TextEncoder,setTimeout,clearTimeout};
 vm.createContext(scope);vm.runInContext(source,scope);
 scope.fetchResource=(url,label)=>schedule(label,delays[label],()=>{
  if(label===fail)throw Error('synthetic network failure');
  return {json:async()=>metadata,arrayBuffer:async()=>Uint8Array.of(models.indexOf(label)+1).buffer};
 });
 scope.loadOrt=()=>schedule('ort',delays.ort,()=>{});
 scope.ensureSentencepieceLoaded=()=>{};
 scope.parseNpyFloat32=()=>({shape:[1,1,1024],data:new Float32Array(1024)});
 scope.makeSession=async bytes=>{const i=bytes[0]-1;compiling++;peak=Math.max(peak,compiling);try{return await schedule('compile:'+models[i],compile[i],()=>({release:async()=>{}}));}finally{compiling--;}};
 vm.runInContext('runtime={InferenceSession:{create:makeSession}};',scope);
 let settled=false,error;
 scope.loadBundle('english_2026-04',{initialLoad,customOnly:true}).then(()=>settled=true,e=>{settled=true;error=e;});
 for(let step=0;step<100;step++){
  await new Promise(setImmediate);
  if(queue.length===0){if(settled)break;throw Error('simulation deadlock');}
  queue.sort((a,b)=>a.at-b.at);const next=queue.shift();clock=next.at;next.run();
 }
 assert.equal(settled,true);
 const ready=events.find(e=>e.name==='loaded'&&e.phase==='emit')?.at;
 return {events,ready,peak,error,at:(name,phase='start')=>events.find(e=>e.name===name&&e.phase===phase)?.at};
}
// The previously deployed dependency chain: metadata and runtime overlap,
// then each model download/compile, tokenizer, and optional BOS serially.
const baseline=(d,bos=true)=>Math.max(d.ort,d['Bundle metadata'])+models.reduce((n,k,i)=>n+d[k]+compile[i],0)+d.Tokenizer+(bos?d['Voice conditioning data']:0);
test('hybrid starts independent work early; all four ONNX sessions still allocate serially',async()=>{
 const r=await runTrace(cold);assert.ifError(r.error);
 assert.equal(r.at('text_conditioner'),0);assert.equal(r.at('Tokenizer'),900);assert.equal(r.at('Voice conditioning data'),900);
 assert.equal(r.peak,1);assert.equal(r.events.filter(e=>e.name.startsWith('compile:')&&e.phase==='start').length,4);
 for(const name of [...models,'Tokenizer','Voice conditioning data'])assert.equal(r.events.filter(e=>e.name===name&&e.phase==='start').length,1);
 assert.equal(r.ready,baseline(cold)-cold.text_conditioner-cold.Tokenizer-cold['Voice conditioning data']);
 console.log(`Synthetic cold startup: baseline=${baseline(cold)}ms, hybrid=${r.ready}ms`);
});
test('cached warm network trace also improves without altering load order',async()=>{
 const r=await runTrace(warm);assert.ifError(r.error);assert.equal(r.peak,1);assert.equal(r.ready,baseline(warm)-45);
 console.log(`Synthetic cached startup: baseline=${baseline(warm)}ms, hybrid=${r.ready}ms`);
});
test('early download failure fails closed; never emits ready',async()=>{
 for(const fail of ['text_conditioner','Tokenizer','Voice conditioning data']){
  const r=await runTrace(cold,{fail});assert.match(r.error?.message||'',/synthetic network failure/);assert.equal(r.ready,undefined);assert.ok(r.peak<=1);
 }
});
test('language reload does not prefetch a heavy model and optional BOS is not requested',async()=>{
 const r=await runTrace(cold,{initialLoad:false,bos:false});assert.ifError(r.error);assert.equal(r.at('text_conditioner'),900);assert.equal(r.at('Voice conditioning data'),undefined);assert.equal(r.ready,baseline(cold,false)-cold.Tokenizer);assert.equal(r.peak,1);
});
test('foreground prewarm respects local provider, hidden state, active speech, and old core mode',async()=>{
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 const fn=html.slice(html.indexOf('function resumeHybridVoice()'),html.indexOf('document.addEventListener("visibilitychange",resumeHybridVoice)'));
 let calls=0,provider='local';const scope={document:{hidden:false},speaking:false,currentVoiceProvider:()=>provider,URLSearchParams,location:{search:''},prewarmVoice:()=>calls++};vm.createContext(scope);vm.runInContext(fn,scope);
 scope.resumeHybridVoice();assert.equal(calls,1);
 scope.document.hidden=true;scope.resumeHybridVoice();scope.document.hidden=false;
 scope.speaking=true;scope.resumeHybridVoice();scope.speaking=false;
 provider='moss';scope.resumeHybridVoice();provider='local';
 scope.location.search='?speechcore=1';scope.resumeHybridVoice();assert.equal(calls,1);
 assert.match(html,/document\.addEventListener\("visibilitychange",resumeHybridVoice\)/);assert.match(html,/window\.addEventListener\("pageshow",resumeHybridVoice\)/);assert.match(html,/Hybrid — original cloned voice \(on device\)/);
});
