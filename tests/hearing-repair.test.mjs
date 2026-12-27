import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createDuplexEngine} from '../duplex-engine.mjs'
const {createPlaybackGuard,createUtteranceDetector,rejectCapturedSpeech}=new Function(readFileSync('voice-capture.js','utf8')+';return {createPlaybackGuard,createUtteranceDetector,rejectCapturedSpeech}')()
const feed=(d,n,x)=>{let out;for(let i=0;i<n;i++)out=d.push(new Float32Array(512).fill(x))||out;return out}
test('short clear stop survives but a click and uncertain command do not',()=>{
 const d=createUtteranceDetector(16000)
 feed(d,1,.06);assert.ok(!feed(d,24,0))
 feed(d,4,.06);const f=feed(d,24,0)
 assert.ok(f.brief)
 const reject=rejectCapturedSpeech(f,()=>false)
 assert.equal(reject('Stop!'),false)
 assert.equal(reject('Send a message'),true)
})
test('late echo with dropped word cannot interrupt after original history expires',async()=>{
 const g=createPlaybackGuard()
 g.remember('How can I help you with your project today?',0)
 const snapshot=g.snapshot(500)
 const echo='How can I help with your project today'
 assert.equal(g.matches(echo,8500),false)
 let interrupts=0
 const d=createDuplexEngine({verify:()=>true,recognize:x=>x,interrupt:()=>interrupts++,respond:()=>{}})
 d.start()
 assert.equal(await d.submit(echo,snapshot),false)
 assert.equal(await d.submit('Alfred stop',snapshot),true)
 assert.equal(interrupts,1)
 assert.equal(snapshot('How can I help stop your project today'),false)
})
test('repeated mid-sentence pauses stop wasting a full transcription pass',()=>{
 const starts=[]
 const d=createUtteranceDetector(16000,{preview:f=>{starts.push(f)}})
 for(let i=0;i<2;i++){
  feed(d,12,.07);feed(d,7,0);feed(d,10,.07)
  const final=feed(d,26,0)
  assert.equal(starts.length,i+1)
  assert.equal(starts[i].length===final.length,i===1)
 }
})
test('only a near tie in the direct project request uses vocabulary bias',()=>{
 const bias=new Function('self',readFileSync('whisper-trial-worker.js','utf8')+';return projectVocabulary')({})
 for(const [start,diff,changed] of [[6822,1,true],[6822,4,false],[1234,1,false]]){
  const data=new Float32Array(51864).fill(-20)
  data[5147]=0;data[6577]=-diff
  bias([[50257n,50362n,BigInt(start),262n]],{data})
  assert.equal(data[6577]>0,changed)
 }
})
