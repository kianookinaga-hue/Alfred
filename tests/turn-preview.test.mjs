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
 for(let n=1;n<50;n++){
  if(resume&&n===10)loud()
  const end=d.push(new Float32Array(512))
  if(end)return n
  await new Promise(r=>setImmediate(r))
 }
}
test('only complete local exchanges finish on the shorter pause',async()=>{
 for(const text of ['Are you there?','Can you hear me?','Thank you.'])assert.equal(await pauseFrames(text),12)
 for(const text of ['Hello,','Thanks for the help','Call David','Not now',''])assert.equal(await pauseFrames(text),21)
 assert.equal(await pauseFrames('Are you there?',true),30)
})
test('Hawaii clock questions are local without intercepting other requests',()=>{
 const html=readFileSync('index.html','utf8')
 const fn=new Function('getTime','getDate',html.slice(html.indexOf('  function previewReadOnly(text)'),html.indexOf('    if (command === "clear conversation")'))+'return null;}return localCommand')(()=> '7:15 AM HST',()=> 'Wednesday')
 assert.equal(fn('Alfred, what time is it?'),'It’s 7:15 AM in Hawaii, sir.')
 assert.equal(fn("What's today's date?"),'It’s Wednesday in Hawaii, sir.')
 for(const line of ['What time is it in London?','What day is it tomorrow?','What time is it and call David','What is on my calendar?'])assert.equal(fn(line),null)
})
test('completed questions can finish sooner while dangling clauses wait for speech',async()=>{
 for(const text of ['Remind me to','Hello, can you'])assert.equal(await pauseFrames(text),39)
 assert.equal(await pauseFrames('What did I say?'),15)
 assert.equal(await pauseFrames('What did I say?',true),30)
 assert.equal(await pauseFrames('When should I call David?'),21)
})
test('an incomplete command can resume after a long pause without executing a fragment',async()=>{
 let calls=0
 const job=createTurnPreview(async()=>{
  if(++calls===1)throw Object.assign(Error(),{uncertain:true,incomplete:true})
  return 'Remind me to call David'
 },new AbortController().signal,fastTurn)
 const d=createUtteranceDetector(16000,{preview:f=>job.start(f)})
 const push=value=>d.push(new Float32Array(512).fill(value))
 for(let i=0;i<18;i++)push(.1)
 for(let i=0;i<28;i++){
  assert.equal(push(0),null)
  await new Promise(r=>setImmediate(r))
 }
 for(let i=0;i<15;i++)assert.equal(push(.1),null)
 let final
 for(let i=0;i<50&&!final;i++)final=push(0)
 assert.equal(await job.finish(final),'Remind me to call David')
 assert.equal(calls,2)
})
