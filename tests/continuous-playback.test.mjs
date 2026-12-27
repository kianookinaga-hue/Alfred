import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import '../pocket-voice-core.js'
const html=readFileSync('index.html','utf8')
function setup(){
 const nodes=[],calls=[]
 const cloneContext={currentTime:1,state:'running',resume(){},destination:{},
  createBuffer(_,n,rate){return {duration:n/rate,getChannelData:()=>new Float32Array(n)}},
  createBufferSource(){
   const source={connect(){},disconnect(){},start(t){this.at=t},stop(){this.stopped=true}}
   nodes.push(source);return source
  }}
 const env={performance,cloneContext,cloneEpoch:0,speechQueue:Promise.resolve(),speaking:false,
  pocketUtterances:[],voiceStatus:{},playbackGuard:{remember(){}},unlockCloneAudio(){},
  AlfredPocketVoice:{...globalThis.AlfredPocketVoice,approved:()=>false},
  AlfredSignature:{prepared:()=>null},warmOriginalVoice:async()=>({label:'original'}),
  cloneNodes:new Set(),elevenRequest:null,stopDeviceSpeech:null,fastSpeechQueue:{cancel(){}},
  pocketEngine:{cancel(){},async generate(line,send){
   calls.push(line)
   if(line==='error')throw Error('test')
   send(new Float32Array(24000))
   return {ok:true,audioSeconds:1,generatedMs:10}
  }}}
 vm.runInNewContext(html.slice(html.indexOf('function cancelClone()'),html.indexOf('}',html.indexOf('cloneNodes.clear();'))+1)
   +'\n'+html.slice(html.indexOf('function speakOriginal('),html.indexOf('function speak(t,previousText=')),env)
 return {nodes,calls,env}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve))
test('next sentence renders before first ends, with no gap, overlap or early completion',async()=>{
 const {env,nodes,calls}=setup()
 const first=env.speakOriginal('First.',0),next=env.speakOriginal('Next.',0)
 await settle()
 assert.deepEqual(calls,['First.','Next.'])
 assert.equal(nodes[1].at,nodes[0].at+1)
 nodes[0].onended();assert.equal(await first,true);assert.equal(env.speaking,true)
 nodes[1].onended();assert.equal(await next,true);assert.equal(env.speaking,false)
})
test('interrupt stops both audible and pre-scheduled audio',async()=>{
 const {env,nodes}=setup()
 const tasks=['First.','Next.'].map(s=>env.speakOriginal(s,0))
 await settle();env.cancelClone()
 assert.deepEqual(await Promise.all(tasks),[false,false])
 assert.equal(nodes.length,2);assert.ok(nodes.every(n=>n.stopped))
})
test('failed middle generation cannot stall the queue or overlap earlier speech',async()=>{
 const {env,nodes}=setup()
 const tasks=['First.','error','Next.'].map(s=>env.speakOriginal(s,0))
 await settle();assert.equal(nodes[1].at,nodes[0].at+1)
 for(const node of nodes)node.onended()
 assert.deepEqual(await Promise.all(tasks),[true,false,true])
})
