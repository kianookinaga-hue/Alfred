// Visual-only audio diagnostics. No recognition, recording, network requests,
// or changes to the speech queue. Raw microphone samples stay in this renderer.
(function(root){
"use strict";
const BINS=81,WIDTH=512,MAX_AGE=250;
// Turn sampled time-domain PCM into signed, peak-preserving amplitude bars.
function waveform(samples,count=BINS,out=new Float32Array(count)){
 out.fill(0);
 if(!samples?.length)return out;
 for(let i=0;i<count;i++){
  const begin=Math.floor(i*samples.length/count),end=Math.max(begin+1,Math.floor((i+1)*samples.length/count));
  let peak=0;
  for(let j=begin;j<Math.min(end,samples.length);j++){const v=samples[j];if(Number.isFinite(v))peak=Math.max(peak,Math.min(1,Math.abs(v)));}
  // A fixed nonlinear display scale exposes quiet consonants; silence stays zero.
  out[i]=Math.sqrt(peak);
 }
 return out;
}
function phase({playing=false,processing=false,listening=false}={}){
 return playing?"speaking":processing?"processing":listening?"listening":"standby";
}
// Single transparent Web Audio pass-through. If unsupported, the original
// destination is used without affecting voice playback. Never tap microphone
// into this graph.
function outputTap(context){
 let analyser=null;
 try{
  analyser=context.createAnalyser();analyser.fftSize=1024;analyser.smoothingTimeConstant=0;
  analyser.connect(context.destination);
  return {context,analyser,destination:analyser};
 }catch{try{analyser?.disconnect()}catch{}return {context,analyser:null,destination:context.destination};}
}
function readAnalyser(analyser,target){
 if(!analyser)return false;
 try{if(typeof analyser.getFloatTimeDomainData!=="function")return false;analyser.getFloatTimeDomainData(target);return true;}catch{return false;}
}
function create({canvas,state,source,button,readState,clock=()=>performance.now(),raf=fn=>requestAnimationFrame(fn),caf=id=>cancelAnimationFrame(id),visible=()=>!document.hidden,deviceScale=()=>root.devicePixelRatio||1}){
 const ctx=canvas.getContext("2d");const bars=new Float32Array(BINS),mic=new Float32Array(WIDTH);
 let microphoneAt=-Infinity,last=-Infinity,frameId=null,stopped=false,tap=null,native=null,lastSource="",lastPhase="",lastPaint="",size={w:0,h:0,dpr:1};
 const setText=(el,value)=>{if(el&&el.textContent!==value)el.textContent=value;};
 function input(samples){
  const now=clock();if(now-microphoneAt<33||!samples?.length)return;
  microphoneAt=now;mic.fill(0);
  // The worklet immediately recycles its buffer. Copy a bounded sample window,
  // never retain the transferred frame or the transcript.
  const n=Math.min(mic.length,samples.length);mic.set(samples.subarray(samples.length-n),mic.length-n);
 }
 function resetInput(){microphoneAt=-Infinity;mic.fill(0);}
 function playbackDestination(context){
  if(tap?.context!==context){try{tap?.analyser?.disconnect()}catch{}tap=outputTap(context);}
  return tap.destination;
 }
 let nativeEpoch=0;
 function stopNativeMeter(){
  nativeEpoch++;const m=native;native=null;
  if(m){try{m.input?.disconnect()}catch{}try{m.analyser?.disconnect()}catch{}m.stream?.getTracks().forEach(t=>t.stop());}
 }
 // Apple SpeechRecognition exposes recognition events, not PCM. On a separate,
 // explicit user gesture a visual-only microphone source may be opened. It is
 // never connected to speakers or passed to recognition; caller owns lifecycle.
 async function startNativeMeter({context,getStream,valid}){
  stopNativeMeter();const epoch=nativeEpoch;
  let stream,inputNode,analyser;
  try{
   stream=await getStream();
   if(epoch!==nativeEpoch||!valid()||context.state!=="running")throw Error("Microphone waveform session ended.");
   inputNode=context.createMediaStreamSource(stream);analyser=context.createAnalyser();analyser.fftSize=1024;analyser.smoothingTimeConstant=0;inputNode.connect(analyser);
   native={stream,input:inputNode,analyser};
   for(const t of stream.getTracks())t.addEventListener?.("ended",()=>{if(native?.stream===stream)stopNativeMeter();},{once:true});
   return true;
  }catch{try{inputNode?.disconnect()}catch{}try{analyser?.disconnect()}catch{}stream?.getTracks().forEach(t=>t.stop());return false;}
 }
 const output=new Float32Array(1024);
 function draw(){
  if(stopped||!visible())return;
  if(canvas.offsetParent===null)return;
  const now=clock(),s=readState(),mode=phase(s);
  if(mode!==lastPhase){lastPhase=mode;(canvas.closest?.(".portrait")||canvas.parentElement).dataset.state=mode;setText(state,mode.toUpperCase());}
  let data=null,label="No active audio signal";
  if(mode==="speaking"){
   if(readAnalyser(tap?.analyser,output)){data=output;label="Alfred voice · live signal";}
   else label="Alfred voice · level unavailable";
  }else if(mode==="listening"){
   if(native&&native.stream.getTracks().some(t=>t.readyState==="live"&&!t.muted)&&readAnalyser(native.analyser,output)){data=output;label="Microphone · live signal";}
   else if(now-microphoneAt<=MAX_AGE){data=mic;label="Microphone · live signal";}
   else label=s.native?"Native hearing · audio level unavailable":"Microphone · awaiting audio";
  }else if(mode==="processing")label="Preparing response";
  if(label!==lastSource){lastSource=label;setText(source,label);}
  if(button){const hide=!s.native||mode!=="listening";if(button.hidden!==hide)button.hidden=hide;setText(button,native?"Disable microphone waveform":"Enable microphone waveform");}
  if(!ctx)return;
  const bounds=canvas.getBoundingClientRect(),w=Math.round(bounds.width),h=Math.round(bounds.height),dpr=Math.min(2,Math.max(1,deviceScale()));
  if(!w||!h)return;
  const changedSize=w!==size.w||h!==size.h||dpr!==size.dpr;
  if(!data&&!changedSize&&lastPaint===mode)return;lastPaint=data?"signal":mode;
  if(changedSize){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);size={w,h,dpr};}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const y=h/2,margin=6,step=(w-2*margin)/BINS;
  ctx.strokeStyle="#47141a";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(margin,y);ctx.lineTo(w-margin,y);ctx.stroke();
  if(!data)return;waveform(data,BINS,bars);
  ctx.strokeStyle=mode==="speaking"?"#e0444b":"#b62d39";ctx.lineWidth=Math.max(1,Math.min(2.3,step*.53));ctx.beginPath();
  for(let i=0;i<BINS;i++){const amplitude=bars[i]*h*.43;if(amplitude<.35)continue;const x=margin+(i+.5)*step;ctx.moveTo(x,y-amplitude);ctx.lineTo(x,y+amplitude);}
  ctx.stroke();
 }
 function tick(){frameId=null;if(stopped||!visible())return;const now=clock();if(now-last>=33){last=now;try{draw()}catch{}}frameId=raf(tick);}
 function resume(){if(!stopped&&visible()&&frameId===null)frameId=raf(tick);}
 function pause(){if(frameId!==null)caf(frameId);frameId=null;resetInput();stopNativeMeter();}
 function dispose(){pause();stopped=true;try{tap?.analyser?.disconnect()}catch{}tap=null;}
 return {input,resetInput,playbackDestination,startNativeMeter,stopNativeMeter,get nativeMeterActive(){return !!native},resume,pause,dispose,draw};
}
root.AlfredLiveInterface={waveform,phase,outputTap,readAnalyser,create};
})(globalThis);
