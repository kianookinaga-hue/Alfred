import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const {createTurnPreview,createUtteranceDetector}=new Function(readFileSync('voice-capture.js','utf8')+';return {createTurnPreview,createUtteranceDetector}')()
for(const length of [8,28]){
 test('preview overlaps silence without changing endpoint '+length,async()=>{
  let n=0,start,calls=0,end
  const job=createTurnPreview(()=>{calls++;return 'test'},new AbortController().signal)
  const d=createUtteranceDetector(16000,{preview:f=>{start=n;job.start(f)}})
  while(!end&&n<60){end=d.push(new Float32Array(1024).fill(n<length?.1:0));n++}
  assert.equal(await job.finish(end),'test')
  assert.equal(calls,1)
  assert.equal((n-1-start)*64,length===8?448:576)
 })
}
test('continued speech discards preliminary text and waits for worker',async()=>{
 let calls=0
 const p=createTurnPreview(async()=>++calls===1?'partial':'complete',new AbortController().signal)
 const frame=new Float32Array(1024)
 p.start([frame])
 assert.equal(await p.finish([frame,frame]),'complete')
})
test('closed microphone cancels speculative results',async()=>{
 const c=new AbortController(),p=createTurnPreview(()=>'',c.signal)
 const f=[{}];p.start(f);c.abort()
 await assert.rejects(p.finish(f),{name:'AbortError'})
})
