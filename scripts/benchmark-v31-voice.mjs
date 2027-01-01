// Actual JavaScript execution; hardware, Apple recognition, and model output are simulated.
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {confirmedSpeechReply} from "../alfred-core.mjs";
const baseline=process.argv[2];if(!baseline)throw Error("Usage: node scripts/benchmark-v31-voice.mjs /path/to/V30/source");
function scope(dir){const c={performance,setTimeout,clearTimeout};vm.createContext(c);for(const f of ["native-hearing.js","speech-queue.js","pocket-voice-core.js"])vm.runInContext(readFileSync(dir+"/"+f,"utf8"),c);return c;}
const v30=scope(baseline),v31=scope(".");
async function endpoint(c){
 let now=0,seq=0,r,timers=new Map(),debug=[],spoken=[];
 class SR{constructor(){r=this}start(){this.onstart()}abort(){}}
 const engine=c.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,ultraEndpoint:true,canFastCommit:t=>t==="Hey Alfred",route:t=>t,respond:t=>{spoken.push(t);return new Promise(()=>{})},now:()=>now,onDebug:x=>debug.push(x),delay:(f,ms)=>{timers.set(++seq,{f,at:now+ms});return seq},cancel:i=>timers.delete(i)});
 engine.start();r.onspeechstart();r.onresult({results:[Object.assign([{transcript:"Hey Alfred",confidence:.99}],{isFinal:false})]});now=350;r.onspeechend();
 for(const [i,t] of [...timers].sort((a,b)=>a[1].at-b[1].at)){if(t.at<=600&&timers.delete(i)){now=t.at;t.f();}}
 await Promise.resolve();assert.deepEqual(spoken,["Hey Alfred"]);engine.stop();return debug.find(x=>x.commitReason).recognitionMs;
}
function playback(c){
 let now=0,first=null;const buffers=[],ctx={currentTime:0,destination:{},createBuffer(_,n,rate){const pcm=new Float32Array(n);buffers.push(pcm);return {duration:n/rate,getChannelData:()=>pcm}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
 const player=new c.AlfredPocketVoice.StreamPlayer(ctx,{stable:true,adaptiveStart:true,ultraHistory:true,instantStart:true,lead:.015,clock:()=>now,onFirst:t=>first=t});
 for(const t of [40,80,120,160]){now=t;ctx.currentTime=t/1000;player.push(new Float32Array(3840).fill(.2));}
 assert.equal(buffers.reduce((n,p)=>n+p.length,0),15360);const underruns=player.underruns;player.cancel();return {scheduledAudioMs:Math.round(first*1000),underruns};
}
function clause(c){let now=0,first=null;const q=new c.AlfredEarlySpeech(()=>{first??=now;return true},{terminalBoundary:true,realtimeClause:true,ultraClause:true});
 for(const [t,txt] of [[0,"I have checked the details"],[60,"I have checked the details — and we"],[220,"I have checked the details — and we can proceed."]]){now=t;q.update(txt);}return first;}
const h=Array.from({length:12},(_,i)=>({role:i%2?"assistant":"user",content:("Fixture text with \"quotes\" "+i).repeat(100)})),f=Array.from({length:100},(_,i)=>({content:("Saved preference "+i).repeat(15)}));
function legacy(message){const p={message,stream:true,speechPipeline:true,speechTiming:true,history:h.slice(-12).map(x=>({role:x.role,content:String(x.content||"").slice(0,1500)})),memory:f.slice(-100).filter(x=>typeof x?.content==="string").map(x=>({content:x.content.slice(0,160)}))};let b=JSON.stringify(p);while(b.length>24000&&p.history.length){p.history.shift();b=JSON.stringify(p);}while(b.length>24000&&p.memory.length){p.memory.shift();b=JSON.stringify(p);}return b}
const A=v31.AlfredVoicePayload,prepared=A.prepare(h,f);assert.equal(A.build("Example",true,true,prepared),legacy("Example"));
const elapsed=[[],[]],fns=[()=>legacy("Example"),()=>A.build("Example",true,true,prepared)];
for(let i=0;i<9;i++)for(const k of i%2?[1,0]:[0,1]){const start=performance.now();for(let j=0;j<100;j++)fns[k]();elapsed[k].push((performance.now()-start)/100);}
const med=a=>+a.sort((a,b)=>a-b)[a.length>>1].toFixed(4);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function receipt(optimized){const start=performance.now();let r;if(optimized)r=confirmedSpeechReply("Confirmed",()=>sleep(80));else{await sleep(80);r=new Response('data: {"response":"Confirmed"}\n\ndata: [DONE]\n\n');}const reader=r.body.getReader();await reader.read();const first=performance.now()-start;while(!(await reader.read()).done){}return {first,total:performance.now()-start};}
const receipts=[[],[]];for(let i=0;i<5;i++)for(const k of i%2?[1,0]:[0,1])receipts[k].push(await receipt(k));
console.log(JSON.stringify({scope:"Controlled event clocks, simulated PCM bursts, 80ms injected save; measured local JS request-encoding CPU, not live Apple or AI performance.",v30:{endpointMs:await endpoint(v30),clauseStartMs:clause(v30),...playback(v30),payloadEncodingMs:med(elapsed[0]),receiptFirstTextMs:med(receipts[0].map(x=>x.first)),receiptTotalMs:med(receipts[0].map(x=>x.total))},v31:{endpointMs:await endpoint(v31),clauseStartMs:clause(v31),...playback(v31),payloadEncodingMs:med(elapsed[1]),receiptFirstTextMs:med(receipts[1].map(x=>x.first)),receiptTotalMs:med(receipts[1].map(x=>x.total))}},null,2));
