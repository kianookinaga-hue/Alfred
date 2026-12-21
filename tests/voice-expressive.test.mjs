import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {analyseProsody,joinPCM,AUDITION_SEED} from '../research/voice-preview/public/prosody-lab.mjs';
const worker=readFileSync(new URL('../research/voice-preview/public/inference-worker.js',import.meta.url),'utf8');
function model(search){const c=vm.createContext({self:{location:{origin:'https://preview.test',search},postMessage(){}},navigator:{userAgent:'Chrome'}});vm.runInContext(worker,c);return c;}
function settings(search){return JSON.parse(vm.runInContext('JSON.stringify({temp:CUSTOM_VOICE_TEMPERATURE,steps:LSD_STEPS,stems:MODEL_STEMS,main:bundlePath(DEFAULT_LANGUAGE,MODEL_STEMS.flow_lm_main)})',model(search)));}
test('expressive audition changes neural sampling without changing recording model identity; studio alone uses FP32 spine',()=>{
 const match=settings('?previewSafe=1&fidelity=1'),natural=settings('?previewSafe=1&fidelity=1&expressive=1'),studio=settings('?previewSafe=1&fidelity=1&expressive=1&studio=1');
 assert.equal(match.steps,2);assert.equal(match.temp,.65);assert.equal(natural.steps,3);assert.equal(natural.temp,.76);assert.deepEqual(natural.stems,match.stems);assert.match(studio.main,/models-fidelity\/onnx\/english_2026-04\/flow_lm_main.onnx$/);assert.equal(studio.steps,natural.steps);
 for(const k of Object.keys(match.stems).filter(k=>k!=='flow_lm_main'))assert.equal(studio.stems[k],match.stems[k]);
});
test('audition noise is repeatable across voice profiles; normal turns remain random',()=>{const c=model('?fidelity=1&expressive=1');const seq=seed=>JSON.parse(vm.runInContext(`JSON.stringify(Array.from({length:8},voiceRandom(${seed})))`,c));assert.deepEqual(seq(AUDITION_SEED),seq(AUDITION_SEED));assert.notDeepEqual(seq(AUDITION_SEED),seq(AUDITION_SEED+1));assert.equal(vm.runInContext('voiceRandom(undefined)===Math.random',c),true);});
test('pitch analysis distinguishes flat from varied delivery, rejects silence and ignores uniform gain',()=>{const rate=24000,tone=(hz,n=rate)=>Float32Array.from({length:n},(_,i)=>.15*Math.sin(2*Math.PI*hz*i/rate));const flat=analyseProsody(tone(120));const varied=analyseProsody(joinPCM([tone(90),tone(170)]));assert.ok(Math.abs(flat.medianHz-120)<3);assert.ok(flat.pitchRangeST<.5);assert.ok(varied.pitchRangeST>8);assert.equal(analyseProsody(new Float32Array(rate)),null);assert.ok(Math.abs(analyseProsody(Float32Array.from(tone(120),x=>x*.5)).medianHz-flat.medianHz)<.1);});
test('sample join refuses truncation and preserves every PCM value',()=>{const a=new Float32Array([.1,.2]),b=new Float32Array([.3,.4]);assert.deepEqual(joinPCM([a,b]),new Float32Array([.1,.2,.3,.4]));assert.equal(joinPCM([a,b],3),null);});
