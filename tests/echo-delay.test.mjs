import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createLocalRecognizer} from '../auditory-recognizer.mjs'
const create=new Function(readFileSync('voice-capture.js','utf8')+';return createPlaybackGuard')()
test('late and imperfect echo suppressed while fresh interruptions still work',()=>{
 const g=create()
 g.remember('Good evening, sir. How can I help you with your project?',1)
 g.remember('We can begin now.',1000)
 assert.ok(g.matches('How can I help you on your project?',4000))
 assert.ok(g.matches('your project we can begin',4000))
 for(const q of ['Alfred stop','stop','Alfred how can I help you with your project','please cancel that reminder'])assert.ok(!g.matches(q,4000))
 assert.ok(!g.matches('good evening sir',8000))
 g.remember('Good evening sir',9000);g.clear();assert.ok(!g.matches('good evening sir',9001))
})
test('on-device quality option reaches worker at load',async()=>{
 for(const quality of ['tiny','base']){
  const worker={postMessage(msg){assert.equal(msg.quality,quality);queueMicrotask(()=>this.onmessage({data:{type:'ready'}}))},terminate(){}}
  const r=createLocalRecognizer({quality,makeWorker:()=>worker});await r.load();r.close()
 }
})
