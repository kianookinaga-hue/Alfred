import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createLocalRecognizer} from '../auditory-recognizer.mjs'
const worker=()=>new Function('self',readFileSync('whisper-trial-worker.js','utf8')+';return {initRecognizer,decode,needsReview,reconcile}')({})
const preview=new Function(readFileSync('voice-capture.js','utf8')+';return createTurnPreview')()
test('local recheck uses the same samples and loads once for ambiguous turns only',async()=>{
 const w=worker(),audio=new Float32Array(24000),loads=[]
 let first='Hello',second=''
 await w.initRecognizer(async(_,name)=>{
  loads.push(name)
  return async pcm=>{assert.equal(pcm,audio);return {text:name.includes('moonshine')?first:second}}
 },'moonshine')
 assert.equal((await w.decode(audio)).text,'Hello')
 assert.equal(loads.length,1)
 for(const [a,b] of [["Alfred's stock-pocking.",'Alfred stop talking'],['Shack the bat computer.','Check the Batcomputer.'],['How can I fix you grip clock','How can I fix your transcription?']]){
  first=a;second=b
  assert.equal((await w.decode(audio)).text,b)
 }
 assert.equal(loads.length,2)
 first='Call David';second='Call Daniel'
 assert.ok((await w.decode(audio)).uncertain)
})
test('conflicting actions and uncertain names do not get substituted',()=>{
 const {needsReview,reconcile}=worker()
 for(const [a,b] of [['Delete the back computer','Check the Batcomputer'],['Remind me at nine','Remind me at five'],['Make a note check the bet','Make a note check the bed'],['Send David a message','Send Daniel a message'],['Alfred’s watch','Send a message']]){
  assert.equal(needsReview(a),true)
  assert.equal(reconcile(a,b),null)
 }
 assert.equal(needsReview('Alfred stop talking'),false)
})
test('uncertain preview requests repetition without duplicate inference or worker restart',async()=>{
 let calls=0,starts=0
 const r=createLocalRecognizer({makeWorker:()=>{
  starts++
  return {terminate(){},postMessage({type}){
   const data=type==='load'?{type:'ready'}:++calls===1?{type:'uncertain'}:{type:'result',text:'Hi'}
   queueMicrotask(()=>this.onmessage({data}))
  }}
 }})
 const frames=[new Float32Array(3000)]
 const p=preview(f=>r.recognize(f[0]),new AbortController().signal)
 p.start(frames)
 await assert.rejects(p.finish(frames),/repeat/)
 assert.equal(calls,1)
 assert.equal(await p.finish(frames),'Hi')
 assert.equal(starts,1)
 r.close()
})
test('only equivalent times agree and message content stays literal',()=>{
 const {reconcile}=worker()
 assert.equal(reconcile('Remind me to-morrow at nine to call David.', 'Remind me tomorrow at 9 to call David.'),'Remind me tomorrow at 9 to call David.')
 assert.equal(reconcile('Remind me to-morrow at nine to call David.', 'Remind me tomorrow at 8 to call David.'),null)
 assert.equal(reconcile('Send nine to David','Send 9 to David'),null)
 assert.equal(reconcile('Send $5 to David','Send 5 to David'),null)
 assert.equal(reconcile('Wipe the bad computer','Check the Batcomputer'),null)
})
test('background load and first recheck share a single model',async()=>{
 const w=new Function('self',readFileSync('whisper-trial-worker.js','utf8')+';return {initRecognizer,decode,prepareChecker}')({})
 let loads=0
 await w.initRecognizer(async(_,name)=>{
  if(name.includes('moonshine'))return async()=>({text:'Call David'})
  loads++
  return async()=>({text:'Call David'})
 },'moonshine')
 const [,,result]=await Promise.all([w.prepareChecker(),w.prepareChecker(),w.decode(new Float32Array(3000))])
 assert.equal(loads,1)
 assert.equal(result.text,'Call David')
})

test('relative reminders agree on the duration alone without rewriting instructions',async()=>{
 const {reconcile}=worker()
 const {parseReminder}=await import('../reminders.js')
 const words='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ')
 for(const kind of ['in','every'])for(const [i,word] of words.entries()){
  const prefix='Remind me '+kind+' '
  const title=' minutes to call Dana on 555 1234'
  const first=prefix+word+title,second=prefix+(i+1)+title
  assert.equal(reconcile(first,second),first)
  assert.equal(reconcile(second,first),second)
  assert.equal(parseReminder(first,1000).op,'add')
  assert.deepEqual(parseReminder(first,1000),parseReminder(second,1000))
  for(const conflict of [prefix+(i+2)+title,second.replace('Dana','David'),second.replace('1234','1235'),second.replace('minutes','hours'),second.replace('call','do not call')])
   assert.equal(reconcile(first,conflict),null)
 }
 assert.equal(reconcile('Remind me in five minutes to buy two','Remind me in 5 minutes to buy 2'),null)
})
test('unfinished commands need more speech before a second listen',async()=>{
 const w=worker(),loads=[]
 await w.initRecognizer(async(_,name)=>{
  loads.push(name)
  return async()=>({text:'Remind me to'})
 },'moonshine')
 assert.equal((await w.decode(new Float32Array(24000))).incomplete,true)
 assert.equal(loads.length,1)
})
