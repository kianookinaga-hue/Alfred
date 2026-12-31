import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import "../pocket-voice-core.js";
const P=globalThis.AlfredPocketVoice;
test("V21 160 ms reserve needs two fast chunks and proven fast voice",()=>{
 function run(ultra,step){let t=0,first=null;
  const c={currentTime:0,destination:{},createBuffer(_,n,rate){const a=new Float32Array(n);return {duration:n/rate,getChannelData:()=>a}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
  const p=new P.StreamPlayer(c,{stable:true,adaptiveStart:true,fastHistory:true,ultraHistory:ultra,lead:.015,clock:()=>t,onFirst:at=>first=at});
  t=120;c.currentTime=.12;p.push(new Float32Array(1920).fill(.1));assert.equal(first,null);
  t+=step;c.currentTime=t/1000;p.push(new Float32Array(1920).fill(.1));p.cancel();return first;}
 assert.equal(run(false,20),null);assert.equal(run(true,80),null);assert.ok(Math.abs(run(true,20)-.155)<1e-9);
});
test("V21 decoder overlaps independent autoregressive model, never overlaps decoder state, preserves audio order",async()=>{
 const messages=[];let activeDecode=0,maxDecode=0,overlap=false,decodeIndex=0,arCalls=0;
 const scope={performance,setTimeout,clearTimeout,console:{log(){}},self:{location:{origin:"https://alfred.test"},postMessage(m){messages.push(m)}},mock:{
  async ar(input){if(input.sequence.dims[1]===0)return {};if(activeDecode)overlap=true;arCalls++;return {conditioning:{},eos_logit:{data:[arCalls>=6?0:-10]}}},
  async decode(input){activeDecode++;maxDecode=Math.max(maxDecode,activeDecode);await new Promise(r=>setTimeout(r,4));activeDecode--;const n=input.latent.dims[1];const data=new Float32Array(n*1920);for(let i=0;i<n;i++)data.fill(++decodeIndex,i*1920,(i+1)*1920);return {audio:{data}}},
 }};
 vm.createContext(scope);vm.runInContext(await readFile(new URL("../inference-worker.js",import.meta.url),"utf8"),scope);
 await vm.runInContext(`
  runtime={Tensor:class {constructor(type,data,dims){Object.assign(this,{type,data,dims})}}};
  isGenerating=true;voiceConditioningCache.set("custom",{});bundleMetadata={flow_lm_state_manifest:[],mimi_state_manifest:[]};
  tokenizerProcessor={encodeIds:()=>[1]};textConditionerSession={outputNames:["emb"],run:async()=>({emb:{dims:[1,1,1024],data:new Float32Array(1024)}})};
  flowLmMainSession={run:mock.ar};flowLmFlowSession={run:async()=>({flow_dir:{data:new Float32Array(32)}})};stTensors=[{s:{},t:{}}];
  mimiDecoderSession={outputNames:["audio"],run:mock.decode};runGenerationPipeline("custom",["hello"],0,true,true,true);
 `,scope);
 assert.equal(maxDecode,1);assert.equal(overlap,true);assert.equal(activeDecode,0);
 const pcm=messages.filter(x=>x.type==="audio_chunk").flatMap(x=>Array.from(x.data.filter((_,i)=>i%1920===0)));
 assert.deepEqual(pcm,[1,2,3,4,5,6]);
});
