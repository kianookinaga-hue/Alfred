import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {embedVoice} from '../scripts/voice-bootstrap.mjs'

test('voice startup is self-contained even without module requests',async()=>{
 const html=await embedVoice(readFileSync('index.html','utf8'))
 const code=html.match(/<script id="voice-bootstrap">([\s\S]*?)<\/script>/)[1]
 assert.doesNotMatch(html,/import\(["']\.\/(?:auditory-recognizer|whisper-local|duplex-engine|voice-initiative)/)
 const ctx={setTimeout,clearTimeout,Float32Array}
 vm.runInNewContext(code,ctx)
 const api=ctx.AlfredVoice
 for(const key of ['to16k','createDuplexEngine','createVoiceInitiative','createLocalRecognizer'])assert.equal(typeof api[key],'function')
 assert.equal(api.to16k(new Float32Array(4800),48000).length,1600)
 const recognizer=api.createLocalRecognizer({makeWorker:()=>({
  postMessage({type}){queueMicrotask(()=>this.onmessage({data:type==='load'?{type:'ready'}:{type:'result',text:'Hello'}}))},
  terminate(){}
 })})
 await recognizer.load()
 assert.equal(await recognizer.recognize(new Float32Array(1600)),'Hello')
 recognizer.close()
})
test('missing or duplicate bootstrap slots fail the build',async()=>{
 for(const html of ['', '<!-- voice-bootstrap -->'.repeat(2)])await assert.rejects(embedVoice(html),/one voice bootstrap/)
})
