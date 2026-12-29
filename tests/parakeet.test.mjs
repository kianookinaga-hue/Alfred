import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {features} from '../parakeet.mjs'
test('Parakeet frame dimensions and channel normalisation',()=>{
 const signal=Float32Array.from({length:16000},(_,i)=>Math.sin(i/8))
 const copy=signal.slice(),{data,frames}=features(signal)
 assert.equal(frames,130)
 assert.equal(data.length,128*frames)
 for(let i=0;i<128;i++){
  const row=data.subarray(i*frames,(i+1)*frames)
  assert.ok(Math.abs(row.reduce((a,b)=>a+b)/frames)<1e-4)
 }
 assert.deepEqual(signal,copy)
 assert.ok(features(new Float32Array(4000)).data.every(Number.isFinite))
})
test('Parakeet remains local and requires independent agreement on actions',async()=>{
 const source=readFileSync('whisper-trial-worker.js','utf8')
 const output=[]
 const self={postMessage:m=>output.push(m)}
 const run=new Function('self','recognise','verify',source+';parakeet=true;model=recognise;loadCPU=async()=>verify;return self.onmessage')
 let line='Hello',check='Hello',checks=0
 const hear=run(self,async()=>({text:line}),async()=>{checks++;return {text:check}})
 async function turn(value=.4){
  await hear({data:{type:'transcribe',audio:new Float32Array(16000).fill(value)}})
  return output.pop()
 }
 assert.equal((await turn()).text,'Hello')
 assert.equal(checks,0)
 for(const x of [0,NaN,Infinity])assert.equal((await turn(x)).type,'uncertain')
 line='Remind me in five minutes to call Dana'
 check='Remind me in five minutes to call David'
 assert.equal((await turn()).type,'uncertain')
 check='Remind me in 5 minutes to call Dana'
 assert.equal((await turn()).text,line)
 assert.equal(checks,2)
})
