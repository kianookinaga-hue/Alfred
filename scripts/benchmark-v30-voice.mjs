// Exercise actual native endpoint controller and neural pipeline orchestration.
// Inject deterministic speech events and delayed model sessions; no actual mic or model weights.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const baseline=process.argv[2];if(!baseline)throw Error('Usage: node scripts/benchmark-v30-voice.mjs /path/to/V29/inference-worker.js');
const nativeScope={setTimeout,clearTimeout};vm.createContext(nativeScope);vm.runInContext(readFileSync('native-hearing.js','utf8'),nativeScope);
async function endpoint(text,finalDelay,fast){
 let clock=0,timers=new Map(),seq=0,recognizer,commits=[],metrics=[];
 class SR{constructor(){recognizer=this;}start(){this.onstart();}abort(){}}
 const engine=nativeScope.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,canFastCommit:()=>fast,route:t=>t,respond:t=>{commits.push([t,clock]);return new Promise(()=>{});},now:()=>clock,onDebug:x=>metrics.push(x),delay:(f,ms)=>{timers.set(++seq,{f,at:clock+ms});return seq;},cancel:id=>timers.delete(id)});
 const advance=t=>{for(const [id,job] of [...timers].sort((a,b)=>a[1].at-b[1].at)){if(job.at<=t&&timers.delete(id)){clock=job.at;job.f();}}clock=t;};
 const result=final=>recognizer.onresult({results:[Object.assign([{transcript:text,confidence:.99}],{isFinal:final})]});
 engine.start();recognizer.onspeechstart();result(false);advance(300);recognizer.onspeechend();advance(300+finalDelay);await Promise.resolve();result(true);await Promise.resolve();assert.equal(commits.length,1);engine.stop();
 return {endpointToCommitMs:metrics.find(x=>x.commitReason)?.recognitionMs,acceptedText:commits[0][0],reason:metrics.find(x=>x.commitReason)?.commitReason};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function voice(source){
 let frames=0,arCalls=0,first=null,started=performance.now(),pcm=[];
 const scope={performance,setTimeout,clearTimeout,console:{log(){}},self:{location:{origin:'https://alfred.test'},postMessage(m){if(m.type==='audio_chunk'){first??=performance.now()-started;pcm.push(...Array.from(m.data.filter((_,i)=>i%1920===0)));}}},mock:{
 async ar(input){if(!input.sequence.dims[1])return {};await sleep(3);arCalls++;return {conditioning:{},eos_logit:{data:[arCalls>=24?0:-10]}};},
 async decode(input){await sleep(8);const n=input.latent.dims[1],data=new Float32Array(n*1920);for(let i=0;i<n;i++)data.fill(++frames,i*1920,(i+1)*1920);return {audio:{data}};}
 }};
 vm.createContext(scope);vm.runInContext(source,scope);started=performance.now();
 await vm.runInContext(`
 runtime={Tensor:class{constructor(type,data,dims){Object.assign(this,{type,data,dims})}}};isGenerating=true;voiceConditioningCache.set("custom",{});bundleMetadata={flow_lm_state_manifest:[],mimi_state_manifest:[]};
 tokenizerProcessor={encodeIds:()=>[1]};textConditionerSession={outputNames:["emb"],run:async()=>({emb:{dims:[1,1,1024],data:new Float32Array(1024)}})};
 flowLmMainSession={run:mock.ar};flowLmFlowSession={run:async()=>({flow_dir:{data:new Float32Array(32)}})};stTensors=[{s:{},t:{}}];mimiDecoderSession={outputNames:["audio"],run:mock.decode};runGenerationPipeline("custom",["hello"],0,true,true,false);
 `,scope);
 return {first,total:performance.now()-started,pcm};
}
const sources=[readFileSync(baseline,'utf8'),readFileSync('inference-worker.js','utf8')];
const results=[[],[]];for(let i=0;i<7;i++)for(const k of i%2?[1,0]:[0,1])results[k].push(await voice(sources[k]));
for(const r of results.flat())assert.deepEqual(r.pcm,Array.from({length:24},(_,i)=>i+1));
const med=a=>+a.sort((a,b)=>a-b)[a.length>>1].toFixed(2);
const report=a=>({firstPCMms:med(a.map(x=>x.first)),totalMs:med(a.map(x=>x.total)),frameOrderVerified:true});
console.log(JSON.stringify({scope:'Native controller deterministic event clock; actual JS synthesis orchestration with simulated neural sessions, not actual iPhone recognition or neural model speed.',endpoint:{confirmedGreeting:await endpoint('Hello',400,true),substantiveFinal:await endpoint('Explain my project',400,false)},v29:report(results[0]),v30:report(results[1])},null,2));
