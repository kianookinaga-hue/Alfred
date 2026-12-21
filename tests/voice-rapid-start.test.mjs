import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
const code=readFileSync(new URL('../research/voice-preview/public/inference-worker.js',import.meta.url),'utf8');
function context(search='?previewSafe=1&fidelity=1&fastStart=1'){
 const c=vm.createContext({self:{location:{search,origin:'https://preview.test'},crossOriginIsolated:true,crypto:webcrypto,postMessage(){}},navigator:{hardwareConcurrency:8,userAgent:'Chrome'},Float32Array,BigInt64Array,Uint8Array,TextEncoder,console,setTimeout,clearTimeout});
 vm.runInContext(code,c);return c;
}
function settings(search){const c=context(search);return JSON.parse(vm.runInContext('JSON.stringify({stems:MODEL_STEMS,steps:LSD_STEPS,temp:CUSTOM_VOICE_TEMPERATURE,threshold:playbackDecodeThreshold(true,true,0),nonInteractive:playbackDecodeThreshold(true,false,0),threads:voiceThreadCount()})',c));}
test('rapid startup retains approved recording-match model, sampling and quality settings',()=>{const old=settings('?previewSafe=1&fidelity=1'),next=settings('?previewSafe=1&fidelity=1&fastStart=1');assert.deepEqual(next.stems,old.stems);assert.equal(next.steps,old.steps);assert.equal(next.temp,old.temp);assert.equal(next.threshold,old.threshold);assert.equal(old.threshold,6);assert.equal(settings("?previewSafe=1&fidelity=1&fastStart=1&wideBatch=1").threshold,32);assert.equal(next.nonInteractive,old.nonInteractive);assert.equal(next.threads,1);assert.equal(settings('?previewSafe=1&fidelity=1&fastStart=1&threads=2').threads,2);});
test('prepared voice state cache round trips exact tensors, rejects tampering and wrong manifest',async()=>{const c=context();const result=await vm.runInContext(`(async()=>{runtime={Tensor:class {constructor(type,data,dims){Object.assign(this,{type,data,dims})}}};
bundleMetadata={flow_lm_state_manifest:[{input_name:'kv',dtype:'float32',shape:[1,0,2]},{input_name:'position',dtype:'int64',shape:[1]}]};
const state={kv:createTensor('float32',new Float32Array([.125,.5,.25,-.875]),[1,2,2]),position:createTensor('int64',new BigInt64Array([2n]),[1])};
const packed=await packConditionedState(state),restored=await unpackConditionedState(packed);
const exact=restored.kv.data.every((x,i)=>x===state.kv.data[i])&&restored.position.data[0]===2n;
packed[0].data[0]=.3;const corrupt=await unpackConditionedState(packed);
packed[0].name='other';const wrong=await unpackConditionedState(packed);
return {exact,corrupt,wrong};})()`,c);assert.equal(result.exact,true);assert.equal(result.corrupt,null);assert.equal(result.wrong,null);});
test('prepared-state cache refuses excessive tensor allocations',async()=>{const c=context();const result=await vm.runInContext(`(async()=>{bundleMetadata={flow_lm_state_manifest:[{input_name:'kv',dtype:'float32',shape:[8388609]}]};return packConditionedState({kv:{type:'float32',dims:[8388609],data:new Float32Array(8388609)}})})()`,c);assert.equal(result,null);});
test('04 background initialization never unlocks audio or requests a microphone before Start',()=>{const app=readFileSync(new URL('../research/voice-preview/public/preview-app.mjs',import.meta.url),'utf8');const preload=app.slice(app.indexOf('async function preload()'),app.indexOf('async function initHearing()')),warm=app.slice(app.indexOf('async function warm()'),app.indexOf('async function preload()'));assert.match(app,/if\(rapid\(\)\)void preload\(\)/);assert.match(warm,/offlineDecode:fast/);assert.doesNotMatch(warm,/await audio\(/);assert.doesNotMatch(preload,/getUserMedia|attachCapture\(|await audio\(/);assert.match(preload,/await warm\(\)/);assert.match(preload,/await initHearing\(\)/);});
