import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const worker=()=>{const messages=[];const api=new Function('self',readFileSync('whisper-trial-worker.js','utf8')+';return {initRecognizer,decode}')({postMessage:m=>messages.push(m)});return {...api,messages}}
for(const mode of ['tiny','base','unsupported','load failure','device loss','gpu']){
 test('local hearing backend '+mode, async()=>{
  const w=worker(), devices=[],pcm=new Float32Array(1600)
  const gpu={requestAdapter:async()=>({features:new Set(mode==='unsupported'?[]:['shader-f16'])})}
  const pipeline=async(_,name,{device,dtype})=>{
   devices.push(device)
   assert.equal(name,mode==='base'?'Xenova/whisper-base.en':'Xenova/whisper-tiny.en')
   assert.equal(dtype,device==='webgpu'?'fp16':'q8')
   if(device==='webgpu'&&mode==='load failure')throw Error()
   return async audio=>{
    assert.equal(audio,pcm)
    if(device==='webgpu'&&mode==='device loss')throw Error()
    return {text:'hello'}
   }
  }
  await w.initRecognizer(pipeline,['tiny','base'].includes(mode)?mode:'gpu',()=>{},gpu)
  for(let i=0;i<2;i++)assert.equal((await w.decode(pcm)).text,'hello')
  assert.deepEqual(devices,mode==='gpu'?['webgpu']:mode.includes(' ')?['webgpu','wasm']:['wasm'])
  assert.deepEqual(w.messages,mode==='device loss'?[{type:'mode',quality:'tiny'}]:[])
 })
}
const detector=new Function(readFileSync('voice-capture.js','utf8')+';return createUtteranceDetector')()
for(const rate of [44100,48000]){
 test('earlier preview preserves final frames and silence threshold at '+rate,()=>{
  let early,final,start,n=0
  const d=detector(rate,{preview:f=>{early=f;start=n}})
  while(!final&&n<100){n++;final=d.push(new Float32Array(1024).fill(n<=40?.1:0))}
  assert.ok((n-start)*1024/rate>.34)
  assert.ok((n-40)*1024/rate>=.65)
  assert.equal(early.length,final.length)
  assert.ok(final.every((v,i)=>v===early[i]))
 })
}

for(const mode of ['ready','download failure','inference failure']){
 test('Moonshine English '+mode,async()=>{
  const w=worker(),calls=[],audio=new Float32Array(320000)
  const load=async(_,name,config)=>{
   assert.equal(config.device,'wasm')
   assert.equal(config.dtype,'q8')
   calls.push(name)
   if(name==='Xenova/whisper-tiny.en')return async (pcm,options)=>{
    assert.equal(pcm,audio)
    assert.equal(options.logits_processor.length,1)
    return {text:'fallback'}
   }
   assert.equal(name,'onnx-community/moonshine-tiny-ONNX')
   if(mode==='download failure')throw Error('offline')
   return async(pcm,options)=>{
    assert.equal(pcm,audio)
    assert.equal(options.logits_processor,undefined)
    assert.equal(options.max_new_tokens,200)
    if(mode==='inference failure')throw Error('unsupported')
    return {text:'quick'}
   }
  }
  await w.initRecognizer(load,'moonshine',()=>{})
  for(let i=0;i<2;i++)assert.equal((await w.decode(audio)).text,mode==='ready'?'quick':'fallback')
  assert.equal(calls.length,mode==='ready'?1:2)
  assert.deepEqual(w.messages,mode==='inference failure'?[{type:'mode',quality:'tiny'}]:[])
 })
}
test('Quick is default only without an explicit saved model',()=>{
 const html=readFileSync('index.html','utf8')
 const assign=html.match(/try\{(el\("hearing-quality"\).value=.*?);/)[1]
 assert.match(html,/<option value="moonshine" selected>/)
 for(const value of [null,'tiny','base','gpu','moonshine','parakeet']){
  const field={}
  new Function('el','localStorage',assign)(()=>field,{getItem:()=>value})
  assert.equal(field.value,value||'moonshine')
 }
})

test('Quick initialises on silence without forwarding a synthetic command',async()=>{
 const messages=[],calls=[]
 const self={postMessage:m=>messages.push(m),navigator:{}}
 const source=readFileSync('whisper-trial-worker.js','utf8')
  .replace(/await import\("https:\/\/cdn\.jsdelivr\.net[^"]+"\)/,'backend')
 const backend={env:{backends:{onnx:{wasm:{}}}},pipeline:async()=>async(audio,options)=>{
  calls.push({audio,options});return {text:'Send a message'}
 }}
 let preload
 new Function('self','backend','setTimeout',source)(self,backend,(fn,ms)=>{preload=fn;assert.equal(ms,12000)})
 await self.onmessage({data:{type:'load',quality:'moonshine'}})
 assert.equal(typeof preload,'function')
 assert.equal(calls.length,1)
 assert.ok(calls[0].audio.every(v=>v===0))
 assert.equal(calls[0].options.max_new_tokens,2)
 assert.deepEqual(messages.map(x=>x.type),['ready'])
})

test('ordinary speech resets preload but commands check immediately',async()=>{
 const timers=new Map(),loads=[],messages=[]
 const self={postMessage:m=>messages.push(m),navigator:{}}
 const code=readFileSync('whisper-trial-worker.js','utf8').replace(/await import\("https:\/\/cdn\.jsdelivr\.net[^"]+"\)/,'backend')
 let line='Hello'
 const backend={env:{backends:{onnx:{wasm:{}}}},pipeline:async(_,name)=>{
  loads.push(name)
  return async()=>({text:line})
 }}
 new Function('self','backend','setTimeout','clearTimeout',code)(self,backend,fn=>{timers.set(fn,true);return fn},fn=>timers.delete(fn))
 await self.onmessage({data:{type:'load',quality:'moonshine'}})
 const [original]=timers.keys()
 const talk=()=>self.onmessage({data:{type:'transcribe',audio:new Float32Array(16000).fill(.3)}})
 await talk()
 assert.equal(loads.length,1)
 assert.equal(timers.size,1)
 assert.ok(!timers.has(original))
 line='Call David'
 await talk()
 assert.equal(loads.length,2)
 assert.equal(timers.size,0)
 assert.equal(messages.at(-1).text,line)
})
