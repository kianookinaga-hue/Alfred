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

function simulate(stable,step,count){
 let ms=0
 const {env,nodes}=setup()
 const c=env.cloneContext
 const player=new globalThis.AlfredPocketVoice.StreamPlayer(c,{stable,clock:()=>ms,...(stable?{lead:.015}:{})})
 for(let i=0;i<count;i++){
  ms+=step;c.currentTime=ms/1000
  player.push(new Float32Array(5760).fill(.2))
 }
 const before=nodes.length
 player.drain()
 const result={before,gaps:player.underruns,first:nodes[0].at,total:nodes.reduce((n,x)=>n+x.buffer.duration,0)}
 player.cancel()
 return result
}
test('slow 240ms chunks arriving every 800ms stay together through a five second phrase',()=>{
 const old=simulate(false,800,21),now=simulate(true,800,21)
 assert.ok(old.gaps>0)
 assert.equal(now.before,0)
 assert.equal(now.gaps,0)
 assert.equal(now.total,5.04)
})
test('fast synthesis can stream before completion, prepared audio starts sooner',()=>{
 const fast=simulate(true,60,10)
 assert.ok(fast.before>0)
 assert.equal(fast.gaps,0)
 assert.equal(simulate(true,0,1).first,.015)
})
test('long answers split on natural boundaries with every word preserved',()=>{
 const line='We have an appointment with Dr. Hill at nine, followed by the site inspection and an extended review of the repair schedule.'
 const n=globalThis.AlfredPocketVoice.phraseLength(line)
 assert.equal(line.slice(0,n),'We have an appointment with Dr. Hill at nine,')
 assert.equal(line.slice(0,n)+' '+line.slice(n).trim(),line)
})
test('buffered speech shortens long silence while preserving soft consonants and short pauses',()=>{
 const {env}=setup()
 const c=env.cloneContext
 let output
 c.createBuffer=(_,n,rate)=>{output=new Float32Array(n);return {duration:n/rate,getChannelData:()=>output}}
 const player=new AlfredPocketVoice.StreamPlayer(c,{stable:true,lead:.015})
 const pcm=new Float32Array(36000)
 pcm.fill(.01,6000,9000)
 pcm.fill(-.001,21000,25000)
 pcm.fill(.1,27000,30000)
 const original=pcm.slice()
 player.push(pcm)
 player.endPhrase()
 const expected=new Float32Array(1440+3000+4800+9000+2400)
 expected.set(pcm.slice(6000,9000),1440)
 expected.set(pcm.slice(21000,30000),9240)
 assert.deepEqual(output,expected)
 assert.deepEqual(pcm,original)
 player.cancel()
})
test('stream starts after a slow first chunk when subsequent chunks are fast enough',()=>{
 const {env,nodes}=setup()
 const c=env.cloneContext
 let ms=0
 const player=new AlfredPocketVoice.StreamPlayer(c,{stable:true,lead:.015,clock:()=>ms})
 for(const step of [850,95,95,95,95]){
  ms+=step;c.currentTime=ms/1000
  player.push(new Float32Array(5760).fill(.03))
 }
 assert.equal(nodes[0].at,1.04+.015)
 assert.equal(player.underruns,0)
 player.cancel()
})

test('a subsequent sentence arriving just before the scheduled boundary does not insert lead-time silence',()=>{
 const {env,nodes}=setup(),c=env.cloneContext;
 const first=new globalThis.AlfredPocketVoice.StreamPlayer(c,{lead:.015});
 first.push(new Float32Array(24000));c.currentTime=first.next-.005;
 const second=new globalThis.AlfredPocketVoice.StreamPlayer(c,{lead:.015});
 second.notBefore=first.next;second.push(new Float32Array(24000));
 assert.equal(nodes[1].at,first.next);
 first.cancel();second.cancel();
});

test("Apple output gain uses a memoryless soft limiter after EQ and leaves default output unchanged",()=>{
 const nodes=[],dest={name:"destination"};
 const make=(name,fields={})=>{const n={name,...fields,connect(to){this.to=to},disconnect(){this.disconnected=true}};nodes.push(n);return n};
 const c={destination:dest,createWaveShaper:()=>make("shaper"),createBiquadFilter:()=>make("eq",{frequency:{},gain:{},Q:{}})};
 const player=new AlfredPocketVoice.StreamPlayer(c,{outputGain:1.8});
 const shaper=nodes.find(n=>n.name==="shaper");
 assert.equal(shaper.to,dest);assert.equal(nodes.at(-1).to,shaper);
 assert.ok(Math.abs(shaper.curve[2048+512]-.45)<.0001);
 assert.ok(shaper.curve.at(-1)<1&&shaper.curve.at(-1)>.9);
 assert.equal(shaper.curve[2048],0);assert.equal(shaper.curve[0],-shaper.curve.at(-1));
 player.cancel();assert.ok(nodes.every(n=>n.disconnected));
 nodes.length=0;const original=new AlfredPocketVoice.StreamPlayer(c);assert.equal(nodes.some(n=>n.name==="shaper"),false);assert.equal(nodes.at(-1).to,dest);original.cancel();
});

test("V15 adaptive reserve starts after 320ms of very fast PCM, never on a single or slow chunk",()=>{
 const run=(adaptiveStart,steps)=>{
  let ms=0;const {env,nodes}=setup(),c=env.cloneContext;
  const p=new AlfredPocketVoice.StreamPlayer(c,{stable:true,lead:.015,adaptiveStart,clock:()=>ms});
  for(const step of steps){ms+=step;c.currentTime=ms/1000;p.push(new Float32Array(3840).fill(.1))}
  const result={nodes:nodes.length,first:nodes[0]?.at,underruns:p.underruns};
  p.cancel();return result;
 };
 assert.equal(run(true,[40]).nodes,0);
 assert.equal(run(false,[40,40]).nodes,0);
 const fast=run(true,[40,40]);assert.equal(fast.nodes,1);assert.ok(Math.abs(fast.first-.095)<1e-9);assert.equal(fast.underruns,0);
 assert.equal(run(true,[200,200]).nodes,0);
});

test("V15 resumes the audio context while the original model warms, and waits for both before generation",async()=>{
 const {env,nodes,calls}=setup();
 let releaseModel,releaseAudio,modelStarted=false,audioStarted=false;
 env.warmOriginalVoice=()=>{modelStarted=true;return new Promise(r=>releaseModel=r)};
 env.cloneContext.resume=()=>{audioStarted=true;return new Promise(r=>releaseAudio=r)};
 const reply=env.speakOriginal("A new answer.",0);
 await settle();assert.equal(modelStarted,true);assert.equal(audioStarted,true);assert.deepEqual(calls,[]);
 releaseModel({label:"original"});await settle();assert.deepEqual(calls,[]);
 releaseAudio();await settle();assert.deepEqual(calls,["A new answer."]);nodes[0].onended();assert.equal(await reply,true);
});

test('V49 exact original PCM bypasses cancelled generation, but subsequent synthesis waits for drain',async()=>{
 const {env,nodes,calls}=setup();
 let release;
 const generate=env.pocketEngine.generate.bind(env.pocketEngine);
 env.pocketEngine.generate=(line,send)=>line==='Cancelled.'?new Promise(r=>release=r):generate(line,send);
 const old=env.speakOriginal('Cancelled.',0);
 await settle();assert.equal(typeof release,'function');
 env.cancelClone();
 env.AlfredSignature.prepared=line=>line==='Yes, sir.'?new Float32Array(24000).fill(.1):null;
 const ack=env.speakOriginal('Yes, sir.',env.cloneEpoch);
 const next=env.speakOriginal('Next.',env.cloneEpoch);
 await settle();assert.equal(nodes.length,1);assert.deepEqual(calls,[]);
 release({ok:false});await settle();
 assert.equal(await old,false);assert.deepEqual(calls,['Next.']);
 assert.equal(nodes[1].at,nodes[0].at+1);
 nodes[0].onended();nodes[1].onended();
 assert.deepEqual(await Promise.all([ack,next]),[true,true]);
});

test("V50 verified original-reference replay bypasses cancellation without routing a second neural job",async()=>{
 const {env,nodes,calls}=setup();
 const reference={sourceId:"custom",digest:"a".repeat(64),label:"approved original"};
 env.pocketReference=reference;env.AlfredPocketVoice.approved=()=>({sourceId:reference.sourceId,digest:reference.digest});
 env.pocketEngine.cachedPCM=(text,digest)=>text==="Exact reply."&&digest===reference.digest?[new Float32Array(24000).fill(.1)]:null;
 let release;const generate=env.pocketEngine.generate.bind(env.pocketEngine);
 env.pocketEngine.generate=(line,send)=>line==="Old generation."?new Promise(r=>release=r):generate(line,send);
 const old=env.speakOriginal("Old generation.",0);await settle();env.cancelClone();
 const exact=env.speakOriginal("Exact reply.",env.cloneEpoch);await settle();assert.equal(nodes.length,1);assert.deepEqual(calls,[]);
 nodes[0].onended();assert.equal(await exact,true);release({ok:false});assert.equal(await old,false);
});
