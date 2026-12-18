import {wordError} from "./whisper-local.js";
import {createAdaptiveListener,createLocalQueue,cleanCorrections,rememberCorrection,correctionSuggestion} from "./listening-core.js";
const el=id=>document.getElementById(id),status=t=>el("status").textContent=t;
const storageKey="alfred-listening-corrections-v1";
let corrections=[];
try{corrections=cleanCorrections(JSON.parse(localStorage.getItem(storageKey)||"[]"));}catch{}
let worker,ctx,stream,source,node,mute,detector,queue,ready=false,listening=false,starting=false,generation=0,selected="",raw="",results=0;
let lastStatus="",inferenceBusy=false;
function setStatus(text){if(text!==lastStatus){lastStatus=text;status(text);}}
function updateButtons(){
  el("model").disabled=!!worker;
  el("load").disabled=Boolean(worker);
  el("listen").disabled=!ready||starting;
  el("listen").textContent=listening?"Pause listening":"Start listening";
  el("unload").disabled=!worker;
}
function updateCorrections(){
  el("saved-count").textContent=corrections.length+" saved correction"+(corrections.length===1?"":"s");
  const suggestion=correctionSuggestion(corrections,raw);
  el("suggestion").hidden=!suggestion;
  el("suggestion-text").textContent=suggestion;
  el("clear-corrections").disabled=corrections.length===0;
}
function saveCorrections(){
  try{localStorage.setItem(storageKey,JSON.stringify(corrections));return true;}
  catch{setStatus("Correction available for this session only; local storage unavailable.");return false;}
}
function stopCapture(){
  generation++;starting=false;listening=false;queue?.cancel();detector=null;
  if(node?.port){node.port.onmessage=null;node.port.close();}else if(node)node.onaudioprocess=null;
  node?.disconnect();source?.disconnect();mute?.disconnect();stream?.getTracks().forEach(t=>t.stop());
  ctx?.close().catch(()=>{});node=source=mute=stream=ctx=null;
  el("level").value=0;el("audio-state").textContent="MIC OFF";updateButtons();
}
function resetModel(message="Local model unloaded."){
  stopCapture();worker?.terminate();worker=null;queue=null;ready=false;inferenceBusy=false;selected="";
  el("model-state").textContent="NOT LOADED";el("engine").textContent="—";updateButtons();setStatus(message);
}
function renderResult(result){
  if(!listening)return;
  raw=result.text;results++;
  el("raw").textContent=raw||"(No words recognized)";
  el("result-count").textContent=String(results);
  const fmt=ms=>Number.isFinite(ms)?(ms/1000).toFixed(2)+" s":"—";
  el("latency").textContent=fmt(result.turnMs);
  el("inference").textContent=fmt(result.inferenceMs);
  el("endpoint").textContent=fmt(result.endpointMs);
  el("queued").textContent=fmt(result.queuedMs);
  el("audio-duration").textContent=fmt(result.durationMs);
  const wer=wordError(result.expected,raw);
  el("score").textContent=wer===null?"—":(wer*100).toFixed(1)+"%";
  el("heard").value=raw.length<=120?raw:"";el("intended").value="";
  el("remember").disabled=!raw.trim()||raw.length>120;
  updateCorrections();setStatus(result.forced?"Long speech clip ended at its limit. Listening again…":"Listening for your next sentence…");
}
function loadModel(){
  if(worker)return;
  selected=el("model").value;el("engine").textContent=selected==="tiny"?"Whisper Tiny English":"Whisper Base English";
  setStatus("Downloading or restoring the local model…");el("model-state").textContent="LOADING";
  const current=worker=new Worker("./whisper-trial-worker.js?v=2",{type:"module"});
  queue=createLocalQueue({
    send:(data,transfer)=>current.postMessage(data,transfer),
    onResult:renderResult,
    onError:message=>setStatus("Local transcription failed: "+message+". Listening…"),
    onOverflow:()=>setStatus("Device is still transcribing. Wait briefly before the next sentence."),
    onBusy:(busy,pending)=>{inferenceBusy=busy;el("model-state").textContent=ready?(busy?"DECODING"+(pending?" +"+pending:""):"READY"):"LOADING";}
  });
  current.onerror=()=>{if(worker===current)resetModel("Local recognition could not start on this device.");};
  current.onmessage=({data:d})=>{
    if(worker!==current)return;
    if(d.type==="progress"){setStatus("Loading model and runtime"+(Number.isFinite(d.progress)?" · "+Math.round(d.progress)+"%":"…"));return;}
    if(d.type==="warming"){setStatus("Preparing local inference…");return;}
    if(d.type==="load-error"){resetModel("Local model unavailable: "+d.message);return;}
    if(d.type==="ready"){
      ready=true;el("model-state").textContent="READY";updateButtons();
      setStatus("Model ready. Start listening once, then speak naturally.");
      return;
    }
    queue.receive(d);
  };
  current.postMessage({type:"load",model:selected});updateButtons();
}
async function startCapture(){
  if(!ready||listening||starting||document.hidden)return;
  starting=true;updateButtons();const id=++generation;
  let context,media;
  try{
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio||!navigator.mediaDevices?.getUserMedia)throw Error("Microphone capture is unsupported");
    context=new Audio();ctx=context;
    // Don't block initialization while Safari waits for a user gesture.
    context.resume().catch(()=>{});
    media=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(id!==generation||document.hidden){media.getTracks().forEach(t=>t.stop());context.close().catch(()=>{});return;}
    stream=media;detector=createAdaptiveListener(context.sampleRate);
    let lastMeter=0;
    const capture=frame=>{
      if(!listening||id!==generation)return;
      const result=detector.push(frame);
      const now=performance.now();
      if(now-lastMeter>80){
        el("level").value=Math.min(1,result.level*5);
        el("audio-state").textContent=result.state==="calibrating"?"CALIBRATING":result.state==="speech"?"SPEECH":"LISTENING";
        lastMeter=now;
      }
      if(result.state==="calibrating")setStatus("Calibrating for room noise. Stay quiet briefly…");
      else if(result.state==="speech")setStatus("Hearing speech… speak naturally.");
      else if(!inferenceBusy&&!result.clip)setStatus("Listening…");
      if(result.clip){
        setStatus("Transcribing on this device…");
        queue.push(result.clip,el("expected").value);
      }
    };
    let audioNode;
    if(context.audioWorklet)try{
      await context.audioWorklet.addModule("./AlfredMicWorklet.js");
      if(id!==generation)return;
      audioNode=new AudioWorkletNode(context,"alfred-mic",{channelCount:1,processorOptions:{frameSize:1024}});
      audioNode.port.onmessage=e=>capture(e.data);
    }catch{if(id!==generation)return;}
    if(!audioNode){
      audioNode=context.createScriptProcessor(1024,1,1);
      audioNode.onaudioprocess=e=>capture(e.inputBuffer.getChannelData(0).slice());
    }
    if(id!==generation){audioNode.disconnect();return;}
    node=audioNode;source=context.createMediaStreamSource(stream);mute=context.createGain();mute.gain.value=0;
    source.connect(node);node.connect(mute);mute.connect(ctx.destination);
    listening=true;starting=false;updateButtons();
    stream.getAudioTracks().forEach(t=>t.addEventListener("ended",()=>{if(id===generation){stopCapture();setStatus("Microphone disconnected. Start listening to reconnect.");}}));
    setStatus(context.state==="running"?"Calibrating for room noise. Stay quiet briefly…":"Tap anywhere once to activate microphone audio.");
  }catch(e){if(id===generation){stopCapture();setStatus("Microphone unavailable: "+e.message);}}
}
el("load").onclick=loadModel;
el("listen").onclick=()=>{if(listening){stopCapture();setStatus("Listening paused. No microphone audio is being captured.");}else void startCapture();};
el("unload").onclick=()=>resetModel();
el("remember").onclick=()=>{
  try{corrections=rememberCorrection(corrections,el("heard").value,el("intended").value);const saved=saveCorrections();updateCorrections();if(saved)setStatus("Correction remembered on this device. The original transcript is unchanged.");}
  catch(e){setStatus(e.message);}
};
el("clear-corrections").onclick=()=>{corrections=[];saveCorrections();updateCorrections();};
el("heard").oninput=()=>{el("remember").disabled=!el("heard").value.trim();};
document.addEventListener("pointerdown",()=>{if(listening&&ctx?.state!=="running")ctx?.resume().catch(()=>{});},{capture:true,passive:true});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&(listening||starting)){stopCapture();setStatus("Microphone paused in the background. Resume when you return.");}});
window.addEventListener("pagehide",()=>resetModel());
updateButtons();updateCorrections();
