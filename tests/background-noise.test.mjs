import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const create=new Function(readFileSync('voice-capture.js','utf8')+';return createUtteranceDetector')()
for(const rate of [16000,44100,48000]){
 test('steady background does not hold the mic open at '+rate,()=>{
  let seed=47,preview,results=[]
  const d=create(rate,{preview:f=>{preview=f}})
  function feed(seconds,noise,talk=false){
   for(let i=0;i<seconds*rate/512;i++){
    const frame=Float32Array.from({length:512},(_,j)=>{
     seed=seed*16807%2147483647
     return (seed/2147483647-.5)*3.464*noise+(talk?(.06+.04*Math.sin(i))*Math.sin(j*.12):0)
    })
    const result=d.push(frame)
    if(result)results.push(result)
   }
  }
  for(const level of [.012,.03]){
   feed(1.5,level)
   assert.equal(results.length,0)
   assert.equal(d.speaking,false)
   feed(.7,level,true);feed(1.25,level)
   assert.equal(results.length,1)
   const final=results.pop()
   assert.equal(final.length,preview.length)
   assert.ok(final.every((f,i)=>f===preview[i]))
   assert.ok(final.length*512/rate>=.7)
  }
 })
}
