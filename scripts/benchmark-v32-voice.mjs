// Actual JS wall time for streaming adapter; controlled clocks/PCM for voice.
// No paid API, device, or AI model is invoked.
import {performance} from "node:perf_hooks";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import {translateGeminiStream} from "../gemini-stream.js";
const root=process.argv[2];if(!root)throw Error("Usage: node scripts/benchmark-v32-voice.mjs /path/to/v31.1/source");
const old=(await import("data:text/javascript;base64,"+Buffer.from(readFileSync(root+"/gemini-stream.js")).toString("base64"))).translateGeminiStream;
const encoder=new TextEncoder(),sample=Array.from({length:100},(_,i)=>encoder.encode('data: '+JSON.stringify({candidates:[{content:{parts:[{text:"Token "+i+" é. "}]}}]})+'\n\n'));
async function adapter(fn){
 const body=new ReadableStream({start(c){for(const line of sample)c.enqueue(line);c.close();}});
 const start=performance.now(),reader=fn(body).getReader();let first=null,output="",decoder=new TextDecoder();
 for(;;){const {value,done}=await reader.read();if(done)break;first??=performance.now()-start;output+=decoder.decode(value,{stream:true});}
 assert.match(output,/Token 99 é/);assert.match(output,/\[DONE\]/);return {first,total:performance.now()-start};
}
const samples=[[],[]],fns=[old,translateGeminiStream];for(let i=0;i<35;i++)for(const k of i%2?[1,0]:[0,1]){const r=await adapter(fns[k]);if(i>=5)samples[k].push(r);}
const med=x=>+x.sort((a,b)=>a-b)[x.length>>1].toFixed(4);
function voice(dir){
 const ctx={setTimeout,clearTimeout,performance};vm.createContext(ctx);
 for(const f of ["speech-queue.js","pocket-voice-core.js","native-hearing.js"])vm.runInContext(readFileSync(dir+"/"+f,"utf8"),ctx);
 let time=0,first=null;const c={currentTime:0,destination:{},createBuffer(_,n,rate){const data=new Float32Array(n);return {duration:n/rate,getChannelData:()=>data}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
 const p=new ctx.AlfredPocketVoice.StreamPlayer(c,{stable:true,adaptiveStart:true,responsiveStart:true,lead:.015,clock:()=>time,onFirst:at=>first=at});
 for(const t of [500,540,580,620]){time=t;c.currentTime=t/1000;p.push(new Float32Array(3840).fill(.1));}
 const result={firstScheduledMs:Math.round(first*1000),underruns:p.underruns};p.cancel();
 let qFirst=null;const q=new ctx.AlfredEarlySpeech(()=>{qFirst??=time;return true},{terminalBoundary:true,shortAnswer:true});
 for(const [t,text] of [[80,"At noon."],[240,"At noon. You should arrive early."]]){time=t;q.update(text);}
 return {...result,firstClauseMs:qFirst};
}
console.log(JSON.stringify({scope:"Actual JS stream adapter wall time, 30 warmed 100-delta fixtures per version. Voice scheduling and text arrival are controlled-clock simulations, not iPhone playback.",v311:{adapterFirstMs:med(samples[0].map(x=>x.first)),adapterTotalMs:med(samples[0].map(x=>x.total)),...voice(root)},v32:{adapterFirstMs:med(samples[1].map(x=>x.first)),adapterTotalMs:med(samples[1].map(x=>x.total)),...voice(".")}},null,2));
