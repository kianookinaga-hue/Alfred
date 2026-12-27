import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const worker=()=>new Function('self',readFileSync('whisper-trial-worker.js','utf8')+';return {initRecognizer,decode}')({})
for(const mode of ['tiny','base','unsupported','load failure','device loss','gpu']){
 test('local hearing backend '+mode, async()=>{
  const w=worker(), devices=[],pcm=new Float32Array(1600)
  const gpu={requestAdapter:async()=>({features:new Set(mode==='unsupported'?[]:['shader-f16'])})}
  const pipeline=async(_,name,{device,dtype})=>{
   devices.push(device)
   assert.equal(name,mode==='base'?'Xenova/whisper-base.en':'Xenova/whisper-tiny.en')
   assert.equal(dtype,device==='webgpu'?'fp16':'q8')
   if(device==='webgpu'&&mode==='load failure')throw Error()
   return async audio=>{
    assert.equal(audio,pcm)
    if(device==='webgpu'&&mode==='device loss')throw Error()
    return {text:'hello'}
   }
  }
  await w.initRecognizer(pipeline,['tiny','base'].includes(mode)?mode:'gpu',()=>{},gpu)
  for(let i=0;i<2;i++)assert.equal((await w.decode(pcm)).text,'hello')
  assert.deepEqual(devices,mode==='gpu'?['webgpu']:mode.includes(' ')?['webgpu','wasm']:['wasm'])
 })
}
const detector=new Function(readFileSync('voice-capture.js','utf8')+';return createUtteranceDetector')()
for(const rate of [44100,48000]){
 test('earlier preview preserves final frames and silence threshold at '+rate,()=>{
  let early,final,start,n=0
  const d=detector(rate,{preview:f=>{early=f;start=n}})
  while(!final&&n<100){n++;final=d.push(new Float32Array(1024).fill(n<=40?.1:0))}
  assert.ok((n-start)*1024/rate>.34)
  assert.ok((n-40)*1024/rate>=.65)
  assert.equal(early.length,final.length)
  assert.ok(final.every((v,i)=>v===early[i]))
 })
}
