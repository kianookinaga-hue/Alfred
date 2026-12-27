import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const source=readFileSync('voice-capture.js','utf8')
function setup(origin='http://127.0.0.1:8787'){
 const doc=new EventTarget(),ctrl=new AbortController(),partial=[],sockets=[]
 class WS {
  constructor(){sockets.push(this)}
  readyState=1;bufferedAmount=0;messages=[]
  close(){this.closed=true}
  send(x){this.messages.push(x)}
  emit(data){this.onmessage({data})}
 }
 const config={url:'ws://127.0.0.1:3198/audio',token:'A'.repeat(43)+'='}
 const {createLabHearing,restoreEchoCancellation}=new Function('location','document','WebSocket',source+';return {createLabHearing,restoreEchoCancellation}')({origin},doc,WS)
 const make=opts=>createLabHearing({...config,...opts},48000,ctrl.signal,s=>partial.push(s))
 return {doc,ctrl,partial,sockets,make,restoreEchoCancellation}
}
test('lab streaming cannot send audio outside loopback',()=>{
 assert.equal(setup('https://example.org').make(),null)
 assert.equal(setup().make({url:'ws://127.0.0.1.evil.test:80/audio'}),null)
 assert.equal(setup().make({token:'short'}),null)
})
const frames=[new Float32Array(1536).fill(.125)]
test('only final text reaches recognition and uncertainty extends listening',async()=>{
 const {make,sockets,partial}=setup(),live=make()
 live.begin(frames)
 const ws=sockets[0];ws.onopen()
 assert.equal(ws.messages.length,1)
 ws.emit('ready');assert.equal(ws.messages[1].length,512)
 ws.emit('partial hello');assert.deepEqual(partial,['hello'])
 ws.emit('hold');assert.ok(live.hold)
 ws.emit('end');assert.ok(live.complete)
 live.push(frames[0],true);assert.ok(!live.complete)
 live.finish(frames);ws.emit('final hello there')
 assert.equal(await live.recognize(frames,()=>assert.fail()),'hello there')
 assert.ok(ws.closed)
})
test('network interruption falls back once with original audio',async()=>{
 const {make,sockets}=setup(),live=make()
 live.begin(frames);sockets[0].onerror();live.finish(frames)
 assert.equal(await live.recognize(frames,f=>f===frames?'local':''),'local')
})
test('closing the mic discards even an in-flight final',async()=>{
 const {make,sockets,ctrl}=setup(),live=make()
 live.begin(frames);live.finish(frames);ctrl.abort()
 sockets[0].emit('final stale')
 await assert.rejects(live.recognize(frames,()=>assert.fail()),{name:'AbortError'})
 assert.ok(sockets[0].closed)
})
test('retry disabled hardware echo cancellation without losing existing settings',async()=>{
 const {restoreEchoCancellation}=setup()
 let calls=[]
 const track={getSettings:()=>({echoCancellation:false}),getConstraints:()=>({channelCount:1}),applyConstraints(c){calls.push(c);throw Error()}}
 await restoreEchoCancellation(track)
 await restoreEchoCancellation({...track,getSettings:()=>({echoCancellation:true})})
 assert.deepEqual(calls,[{channelCount:1,echoCancellation:{exact:true}}])
})
