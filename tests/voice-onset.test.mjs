import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const c={atob}
vm.runInNewContext(readFileSync('signature.js','utf8'),c)
function play(samples){
 c.AlfredSamples={here:Buffer.from(samples.buffer).toString('base64')}
 return c.AlfredSignature.prepared(c.AlfredSignature.lines.here,null)
}
test('quiet lead-in shortened without changing consonants, internal silence or speech',()=>{
 const raw=new Int16Array(48000)
 raw.fill(100,12000,12480);raw.fill(-12000,24000)
 const audio=play(raw)
 assert.equal(audio.length,raw.length-9600)
 assert.ok(audio.every((v,i)=>v===raw[i+9600]/32768))
 assert.equal(c.AlfredSignature.prepared(c.AlfredSignature.lines.here,{}),null)
})
test('short lead-ins, quiet openings and silent clips stay intact',()=>{
 for(const pos of [0,4800,47999]){
  const raw=new Int16Array(48000);raw.fill(80,pos)
  assert.equal(play(raw).length,raw.length)
 }
})
test('direct PCM decoding preserves every signed 16-bit value and protects overrides',()=>{
 const raw=Int16Array.from({length:65536},(_,i)=>i-32768)
 assert.deepEqual(Array.from(play(raw)),Array.from(raw,x=>x/32768))
 c.AlfredSamples.here=Buffer.alloc(6001).toString('base64')
 assert.equal(c.AlfredSignature.prepared(c.AlfredSignature.lines.here,null),null)
})
