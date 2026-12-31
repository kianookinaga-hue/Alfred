import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {features} from '../parakeet.mjs'
test('Parakeet frame dimensions and channel normalisation',()=>{
 const signal=Float32Array.from({length:16000},(_,i)=>Math.sin(i/8))
 const copy=signal.slice(),{data,frames}=features(signal)
 assert.equal(frames,130)
 assert.equal(data.length,128*frames)
 for(let i=0;i<128;i++){
  const row=data.subarray(i*frames,(i+1)*frames)
  assert.ok(Math.abs(row.reduce((a,b)=>a+b)/frames)<1e-4)
 }
 assert.deepEqual(signal,copy)
 assert.ok(features(new Float32Array(4000)).data.every(Number.isFinite))
})
test('Parakeet remains local and requires independent agreement on actions',async()=>{
 const source=readFileSync('whisper-trial-worker.js','utf8')
 const output=[]
 const self={postMessage:m=>output.push(m)}
 const run=new Function('self','recognise','verify',source+';parakeet=true;model=recognise;loadCPU=async()=>verify;return self.onmessage')
 let line='Hello',check='Hello',checks=0
 const hear=run(self,async()=>({text:line}),async()=>{checks++;return {text:check}})
 async function turn(value=.4){
  await hear({data:{type:'transcribe',audio:new Float32Array(16000).fill(value)}})
  return output.pop()
 }
 assert.equal((await turn()).text,'Hello')
 assert.equal(checks,0)
 for(const x of [0,NaN,Infinity])assert.equal((await turn(x)).type,'uncertain')
 line='Remind me in five minutes to call Dana'
 check='Remind me in five minutes to call David'
 assert.equal((await turn()).type,'uncertain')
 check='Remind me in 5 minutes to call Dana'
 assert.equal((await turn()).text,line)
 assert.equal(checks,2)
})

import {createLocalRecognizer} from '../auditory-recognizer.mjs'
test('Parakeet load failure retries Quick once in the same session',async()=>{
 const modes=[],states=[]
 const r=createLocalRecognizer({quality:'parakeet',onStatus:(...s)=>states.push(s),makeWorker:()=>({
  terminate(){},postMessage({quality,type}){
   if(type==='load')modes.push(quality)
   queueMicrotask(()=>this.onmessage({data:type==='transcribe'?{type:'result',text:'Hello'}:quality==='parakeet'?{type:'error',message:'memory'}:{type:'ready'}}))
  }
 })})
 await Promise.all([r.load(),r.load()])
 assert.deepEqual(modes,['parakeet','moonshine'])
 assert.deepEqual(states,[['loading','parakeet'],['recovering','moonshine'],['loading','moonshine'],['ready','moonshine']])
 assert.equal(await r.recognize(new Float32Array(1000)),'Hello')
 r.close()
})
test('closing the microphone cancels loading without restarting',async()=>{
 let starts=0
 const r=createLocalRecognizer({quality:'parakeet',makeWorker:()=>({terminate(){},postMessage(){starts++}})})
 const waiting=r.load()
 r.close()
 await assert.rejects(waiting,/closed/)
 assert.equal(starts,1)
})
test('audio activity is distinct from recognition readiness and clears on mute',()=>{
 const html=readFileSync('index.html','utf8')
 const setup=html.slice(html.indexOf('    const meter=el("mic-level")'),html.indexOf('    const recognizerReady=hearingModules'))
 const capture=html.slice(html.indexOf('      lastFrame=performance.now();'),html.indexOf('      if(speaking)lastPlaybackFrame='))
 let now=1000,tick
 const meter={},controller=new AbortController()
 const {hear,feed}=new Function('el','performance','speakerAbort','setInterval','clearInterval',
  'const active=true,id=1,session=1,captureSpeakerAbort=speakerAbort;'+setup+
  'return {hear:hearingStatus,feed(frame){'+capture+'}}')(()=>meter,{now:()=>now},controller,f=>{tick=f;return 1},()=>{tick=null})
 hear('loading','parakeet')
 assert.equal(meter.textContent,'No audio frames · Loading Parakeet')
 feed([0,0]);tick()
 assert.equal(meter.textContent,'Quiet · Loading Parakeet')
 feed([0,-.1]);tick()
 assert.equal(meter.textContent,'Sound detected · Loading Parakeet')
 hear('ready','moonshine')
 assert.equal(meter.textContent,'Sound detected · Quick ready')
 now+=1500;tick()
 assert.equal(meter.textContent,'No audio frames · Quick ready')
 controller.abort()
 assert.equal(meter.hidden,true)
 assert.equal(tick,null)
})
