import {to16k,wordError,hasSpeech} from "./whisper-local.js";
const el=id=>document.getElementById(id);
let worker,ctx,stream,source,node,mute,parts=[],timer,recording=false,ready=false;
const status=s=>el("status").textContent=s;
function cleanup(){clearTimeout(timer);node?.disconnect();source?.disconnect();mute?.disconnect();stream?.getTracks().forEach(t=>t.stop());ctx?.close().catch(()=>{});node=source=mute=stream=ctx=null;recording=false;el("stop").disabled=true;}
function finish(){
 if(!recording)return;
 const rate=ctx.sampleRate,total=parts.reduce((n,p)=>n+p.length,0),samples=new Float32Array(total);let at=0;for(const p of parts){samples.set(p,at);at+=p.length;}parts=[];cleanup();
 const audio=to16k(samples,rate).slice(0,240000);
 if(!hasSpeech(audio)){status("No audible speech. Try again.");el("record").disabled=false;return;}
 status("Transcribing locally…");worker.postMessage({type:"transcribe",audio},[audio.buffer]);
}
el("load").onclick=()=>{
 el("load").disabled=true;status("Downloading model and runtime…");
 worker?.terminate();worker=new Worker("./whisper-trial-worker.js",{type:"module"});
 const fail=message=>{cleanup();ready=false;el("load").disabled=false;el("record").disabled=true;status("Local Whisper unavailable: "+message);};
 worker.onerror=()=>fail("worker could not start");
 worker.onmessage=({data:d})=>{
 if(d.type==="progress"){status("Loading Whisper"+(Number.isFinite(d.progress)?" "+Math.round(d.progress)+"%":"…"));return;}
 if(d.type==="ready"){ready=true;el("record").disabled=false;status("Whisper ready. Record your test phrase.");}
 if(d.type==="error")fail(d.message);
 if(d.type==="result"){el("result").textContent=d.text||"(No speech recognized)";const wer=wordError(el("expected").value,d.text);el("score").textContent="Inference: "+(d.elapsed/1000).toFixed(2)+" s"+(wer===null?"":" | Word error rate: "+(wer*100).toFixed(1)+"%");el("record").disabled=false;status("Local transcription complete.");}
 };
 worker.postMessage({type:"load"});
};
el("record").onclick=async()=>{
 if(!ready||recording)return;el("record").disabled=true;parts=[];el("score").textContent="";
 try{
 const Audio=window.AudioContext||window.webkitAudioContext;ctx=new Audio();await ctx.resume();
 stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
 source=ctx.createMediaStreamSource(stream);node=ctx.createScriptProcessor(4096,1,1);mute=ctx.createGain();mute.gain.value=0;
 node.onaudioprocess=e=>{if(recording)parts.push(e.inputBuffer.getChannelData(0).slice());};
 source.connect(node);node.connect(mute);mute.connect(ctx.destination);recording=true;el("stop").disabled=false;status("Recording locally…");timer=setTimeout(finish,15000);
 }catch(e){cleanup();el("record").disabled=false;status("Microphone unavailable: "+e.message);}
};
el("stop").onclick=finish;
window.addEventListener("pagehide",()=>{cleanup();worker?.terminate();});
