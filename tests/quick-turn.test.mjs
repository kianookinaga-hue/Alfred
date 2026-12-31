import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const context={performance,AbortController,setTimeout,clearTimeout}
vm.createContext(context)
for(const path of ['voice-capture.js','speech-queue.js','pocket-voice-core.js'])vm.runInContext(readFileSync(path,'utf8'),context)
test('natural pauses remain intact during accelerated response generation',()=>{
 const d=context.createUtteranceDetector(16000)
 const feed=(n,v)=>{for(let i=1;i<=n;i++)if(d.push(new Float32Array(1024).fill(v)))return i;return 0}
 for(const [speech,expected] of [[8,11],[17,11],[25,13]]){
  feed(speech,.1);assert.equal(feed(20,0),expected)
 }
 feed(7,.1);assert.equal(feed(5,0),0);feed(5,.1);assert.equal(feed(20,0),11)
})
test('first sentence is queued before reasoning ends, no duplicate and a single receipt',async()=>{
 const html=readFileSync('index.html','utf8'),a=html.indexOf('function showVoiceTurnMetrics')
 const calls=[],receipts=[],first='I have checked the garage, sir.',rest='The doors are closed.'
 Object.assign(context,{active:true,processing:false,turn:0,session:1,AlfredSignature:{intent:()=>null},batCommand:()=>null,
 el:()=>({classList:{add(){},remove(){}}}),notice(){},cancelClone(){},conversationAttention:{spoke(){}},voiceInitiative:null,
 brain:{respond:async(_,stream,signal,update)=>{update(first+' The doors');assert.deepEqual(calls,[first]);return first+' '+rest}},
 speak:async s=>{calls.push(s);return true},reportRuntimeEvent:k=>receipts.push(k)})
 vm.runInContext(html.slice(a,html.indexOf("document.getElementById('owner-lock')",a)),context)
 await context.submitVoiceTurn(1,async()=>'Check the garage')
 assert.deepEqual(calls,[first,rest]);assert.deepEqual(receipts,['turn'])
})
