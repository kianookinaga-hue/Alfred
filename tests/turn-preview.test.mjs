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
  assert.equal((n-1-start)*64,length===8?512:640)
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
test('clean 16k silence starts decoding at 160 ms while a soft ending retains its frames',()=>{
 for(const soft of [false,true]){
  let preview,final,started,i=0
  const d=createUtteranceDetector(16000,{preview:f=>{preview=f;started=i}})
  for(let n=0;n<18;n++)d.push(new Float32Array(512).fill(.1))
  for(i=1;i<=30&&!final;i++)final=d.push(new Float32Array(512).fill(soft&&i===6?.002:0))
  assert.equal(started*32,160)
  assert.equal(final.length,soft?26:23)
  assert.equal(preview.length,23)
 }
})

const {fastTurn}=new Function(readFileSync('signature.js','utf8')+';return globalThis.AlfredSignature')()
async function pauseFrames(text,resume=false){
 const job=createTurnPreview(()=>text,new AbortController().signal,fastTurn)
 const d=createUtteranceDetector(16000,{preview:f=>job.start(f)})
 const loud=()=>d.push(new Float32Array(512).fill(.1))
 for(let i=0;i<18;i++)loud()
 for(let n=1;n<35;n++){
  if(resume&&n===10)loud()
  const end=d.push(new Float32Array(512))
  if(end)return n
  await new Promise(r=>setImmediate(r))
 }
}
test('only complete local exchanges finish on the shorter pause',async()=>{
 for(const text of ['Are you there?','Can you hear me?','Thank you.'])assert.equal(await pauseFrames(text),10) // 320 ms; only completed non-actionable exchanges
 for(const text of ['Hello,','Remind me to','Thanks for the help','Call David','Hello, can you','Not now',''])assert.equal(await pauseFrames(text),21)
 assert.equal(await pauseFrames('Are you there?',true),30)
})
test('Hawaii clock questions are local without intercepting other requests',()=>{
 const html=readFileSync('index.html','utf8')
 const fn=new Function('getTime','getDate',html.slice(html.indexOf('  function localCommand(text)'),html.indexOf('    if (command === "clear conversation")'))+'return null;}return localCommand')(()=> '7:15 AM HST',()=> 'Wednesday')
 assert.equal(fn('Alfred, what time is it?'),'It’s 7:15 AM in Hawaii.')
 assert.equal(fn("What's today's date?"),'It’s Wednesday in Hawaii.')
 for(const line of ['What time is it in London?','What day is it tomorrow?','What time is it and call David','What is on my calendar?'])assert.equal(fn(line),null)
})
