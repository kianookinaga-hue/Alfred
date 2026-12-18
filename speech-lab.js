import {HEARING_MODEL as model} from "./hearing-model-v1.js";
import {KEYWORDS,MAX_SAMPLES,keywordFeatures,encodeKeyword,classifyHead,pcm16,validateExample,datasetManifest} from "./speech-lab-core.js";
import {createAdaptiveListener} from "./listening-core.js";
import {wordError} from "./whisper-local.js";
import {listSamples,storeSample,removeSample,clearSamples} from "./speech-lab-vault.js";
const el=id=>document.getElementById(id);
const ADAPTER_KEY="alfred-private-keyword-adapter-v1";
let samples=[],pending=null,ctx,stream,node,source,mute,detector,mic=false,starting=false,generation=0,previewUrl=null,captureTimer;
let whisper=null,whisperReady=false,whisperBusy=false,trainer=null,candidate=null,adapter=null,busy=false;
function status(t){el("status").textContent=t;}
function validAdapter(x){return x?.version===model.version&&x.w2?.length===model.w2.length&&x.b2?.length===model.b2.length&&[...x.w2,...x.b2].every(Number.isFinite);}
try{const saved=JSON.parse(localStorage.getItem(ADAPTER_KEY)||"null");if(validAdapter(saved))adapter=saved;}catch{}
for(const k of KEYWORDS){const opt=document.createElement("option");opt.value=k;opt.textContent=k==="unknown"?"Other word (unknown)":k;el("keyword").append(opt);}
function setControls(){
 const locked=mic||starting||pending||busy;
 for(const id of ["mode","keyword","split"])el(id).disabled=Boolean(locked);
 el("keyword-controls").hidden=el("mode").value!=="keyword";
 el("phrase-controls").hidden=el("mode").value!=="phrase";
 el("record").disabled=Boolean(locked)||samples.length>=MAX_SAMPLES;
 el("cancel-record").disabled=!mic&&!starting;
 el("review").hidden=!pending;
 el("save").disabled=!pending||busy;
 el("discard").disabled=!pending||busy;
 el("decode").disabled=!pending||pending.mode!=="phrase"||!whisperReady||whisperBusy||busy;
 el("load-whisper").disabled=Boolean(whisper)||busy;
 el("whisper-state").textContent=whisperReady?(whisperBusy?"Decoding locally…":"Local Whisper ready"):whisper?"Loading local model…":"Optional local sentence recognizer not loaded";
 el("train").disabled=Boolean(mic||starting||pending||busy||trainer)||samples.filter(e=>e.mode==="keyword"&&e.split==="train").length<12||samples.filter(e=>e.mode==="keyword"&&e.split==="validation").length<6;
 el("apply").disabled=!candidate?.accepted||busy||Boolean(trainer);
 el("reset-adapter").disabled=!adapter||busy||Boolean(trainer);
 el("export").disabled=!samples.length||busy;
 el("clear").disabled=(!samples.length&&!adapter)||busy||Boolean(trainer);
 el("model-status").textContent=adapter?"Personalized research head saved":"Original research model";
}
function invalidate(){candidate=null;el("training-result").hidden=true;}
function renderSamples(){
 const train=samples.filter(x=>x.mode==="keyword"&&x.split==="train").length,validation=samples.filter(x=>x.mode==="keyword"&&x.split==="validation").length;
 el("train-count").textContent=String(train);el("validation-count").textContent=String(validation);el("phrase-count").textContent=String(samples.filter(x=>x.mode==="phrase").length);
 el("sample-count").textContent=samples.length+" of "+MAX_SAMPLES;
 const list=el("examples");list.replaceChildren();
 if(!samples.length){const p=document.createElement("p");p.className="muted";p.textContent="Nothing saved yet.";list.append(p);}
 [...samples].reverse().forEach(e=>{
  const li=document.createElement("div");li.className="sample";
  const details=document.createElement("div");const name=document.createElement("strong");name.textContent=e.text;
  const dt=document.createElement("small");dt.textContent=(e.mode==="keyword"?e.label:"Sentence")+" · "+e.split+" · "+(e.pcm.length/16000).toFixed(1)+" sec";
  details.append(name,dt);const del=document.createElement("button");del.textContent="Delete";del.className="small-button";del.disabled=busy||Boolean(trainer);
  del.addEventListener("click",async()=>{
   if(busy||trainer)return;busy=true;setControls();
   try{await removeSample(e.id);samples=await listSamples();invalidate();status("Recording deleted. A previously saved adaptation is separate; reset it if needed.");}
   catch(err){status("Could not delete: "+err.message);}
   finally{busy=false;renderSamples();}
  });li.append(details,del);list.append(li);
 });
 setControls();
}
function stopMic(){
 generation++;mic=false;starting=false;detector=null;clearTimeout(captureTimer);
 if(node?.port){node.port.onmessage=null;node.port.close();}else if(node)node.onaudioprocess=null;
 node?.disconnect();source?.disconnect();mute?.disconnect();stream?.getTracks().forEach(t=>t.stop());
 ctx?.close().catch(()=>{});ctx=stream=node=source=mute=null;el("meter").value=0;el("mic-state").textContent="MIC OFF";setControls();
}
function discard(){
 pending=null;el("actual").value="";el("heard").textContent="—";el("wer").textContent="";el("preview").removeAttribute("src");el("preview").load();
 if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;setControls();
}
function wavBlob(pcm){
 const b=new ArrayBuffer(44+pcm.length*2),v=new DataView(b);const s=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i));};
 s(0,"RIFF");v.setUint32(4,b.byteLength-8,true);s(8,"WAVE");s(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,"data");v.setUint32(40,pcm.length*2,true);for(let i=0;i<pcm.length;i++)v.setInt16(44+i*2,pcm[i],true);
 return new Blob([b],{type:"audio/wav"});
}
function finish(clip,session){
 stopMic();
 try{
  const pcm=pcm16(clip.audio);const mode=session.mode,label=session.label;
  pending={id:crypto.randomUUID(),mode,split:session.split,label,pcm,audio:clip.audio,heard:"",createdAt:new Date().toISOString()};
  if(mode==="keyword"){
   const h=encodeKeyword(model,keywordFeatures(clip.audio));const original=classifyHead(model,h);
   const personal=adapter?classifyHead(model,h,adapter):null;
   pending.heard=(personal||original).label;
   el("heard").textContent="Original: "+original.label+" ("+Math.round(original.score*100)+"%)"+(personal?" · Your adapted model: "+personal.label+" ("+Math.round(personal.score*100)+"%)":"");
   el("actual").value=label==="unknown"?"":label;
  }else{
   el("heard").textContent="Not transcribed. You can type exactly what you said.";
   el("actual").value="";
  }
  previewUrl=URL.createObjectURL(wavBlob(pcm));el("preview").src=previewUrl;
  el("review-detail").textContent=(pcm.length/16000).toFixed(1)+" seconds · "+(session.split==="validation"?"Validation only":"Training");
  status(clip.forced?"Clip reached its limit. Review the recording before saving.":"Review what you actually said. Save only if you want to retain this recording.");
  setControls();if(mode==="phrase"&&whisperReady)decodePhrase();
 }catch(e){discard();status(e.message);}
}
async function record(){
 if(mic||starting||pending||busy||document.hidden)return;
 const session={mode:el("mode").value,label:el("mode").value==="keyword"?el("keyword").value:"",split:el("split").value};
 const id=++generation;starting=true;setControls();let context,media;
 try{
  const Audio=window.AudioContext||window.webkitAudioContext;
  if(!Audio||!navigator.mediaDevices?.getUserMedia)throw Error("Microphone capture is unavailable");
  context=new Audio();ctx=context;context.resume().catch(()=>{});
  media=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(id!==generation||document.hidden){media.getTracks().forEach(t=>t.stop());context.close().catch(()=>{});return;}
  stream=media;detector=createAdaptiveListener(context.sampleRate);
  let last=0;
  const capture=frame=>{
   if(!mic||id!==generation)return;const r=detector.push(frame),now=performance.now();
   if(now-last>100){el("meter").value=Math.min(1,r.level*5);el("mic-state").textContent=r.state.toUpperCase();last=now;}
   if(r.clip)finish(r.clip,session);
  };
  let audioNode;
  if(context.audioWorklet)try{await context.audioWorklet.addModule("./AlfredMicWorklet.js");if(id!==generation)return;audioNode=new AudioWorkletNode(context,"alfred-mic",{channelCount:1,processorOptions:{frameSize:1024}});audioNode.port.onmessage=e=>capture(e.data);}catch{if(id!==generation)return;}
  if(!audioNode){audioNode=context.createScriptProcessor(1024,1,1);audioNode.onaudioprocess=e=>capture(e.inputBuffer.getChannelData(0).slice());}
  if(id!==generation){audioNode.disconnect();return;}
  node=audioNode;source=context.createMediaStreamSource(stream);mute=context.createGain();mute.gain.value=0;source.connect(node);node.connect(mute);mute.connect(ctx.destination);
  mic=true;starting=false;setControls();
  captureTimer=setTimeout(()=>{if(id===generation){stopMic();status("Practice timed out. No recording was saved.");}},30000);
  stream.getAudioTracks().forEach(t=>t.addEventListener("ended",()=>{if(generation===id){stopMic();status("Microphone disconnected.");}}));
  status(context.state==="running"?"Stay quiet for a moment, then speak. Recording ends automatically when you pause.":"Tap anywhere once to enable microphone audio.");
 }catch(e){if(id===generation){stopMic();status("Microphone unavailable: "+e.message);}}
}
function loadWhisper(){
 if(whisper)return;
 const current=whisper=new Worker("./whisper-trial-worker.js?v=2",{type:"module"});setControls();
 current.onerror=()=>{if(whisper===current){current.terminate();whisper=null;whisperReady=false;whisperBusy=false;setControls();status("Local Whisper worker unavailable.");}};
 current.onmessage=({data:d})=>{
  if(whisper!==current)return;
  if(d.type==="progress"){el("whisper-state").textContent="Downloading local model"+(Number.isFinite(d.progress)?" · "+Math.round(d.progress)+"%":"…");return;}
  if(d.type==="warming"){el("whisper-state").textContent="Preparing local inference…";return;}
  if(d.type==="ready"){whisperReady=true;setControls();if(pending?.mode==="phrase")decodePhrase();return;}
  if(d.type==="load-error"){current.terminate();whisper=null;whisperReady=false;whisperBusy=false;setControls();status("Local Whisper unavailable: "+d.message);return;}
  if(d.type==="result"||d.type==="error"){
   whisperBusy=false;if(pending?.id===d.id){if(d.type==="result"){pending.heard=String(d.text||"").slice(0,400);el("heard").textContent=pending.heard||"(Nothing recognized)";updateWER();}else status("Local transcription failed. You can still type what you said.");}setControls();
  }
 };
 current.postMessage({type:"load",model:"tiny"});
}
function decodePhrase(){
 if(!pending||pending.mode!=="phrase"||!whisperReady||whisperBusy)return;
 const copy=pending.audio.slice();whisperBusy=true;setControls();whisper.postMessage({type:"transcribe",id:pending.id,audio:copy},[copy.buffer]);
}
function updateWER(){
 const error=pending?.mode==="phrase"&&pending.heard?wordError(el("actual").value,pending.heard):null;
 el("wer").textContent=error===null?"":("Word error rate against your correction: "+(error*100).toFixed(1)+"%");
}
async function save(){
 if(!pending||busy)return;
 const {audio,...rest}=pending;const e={...rest,text:el("actual").value};
 try{validateExample(e);}catch(err){status(err.message);return;}
 busy=true;setControls();
 try{await storeSample(e);samples=await listSamples();discard();invalidate();status("Recording and confirmed words saved on this device. Nothing uploaded.");}
 catch(err){status("Could not save locally: "+(err?.message||"storage limit or unavailable"));}
 finally{busy=false;renderSamples();}
}
function train(){
 if(trainer||busy||pending||mic)return;
 invalidate();trainer=new Worker("./speech-lab-trainer.js",{type:"module"});const current=trainer;setControls();renderSamples();status("Training a private keyword adaptation using approved training samples…");
 const done=()=>{current.terminate();trainer=null;renderSamples();};
 current.onerror=()=>{done();status("Local training could not start.");};
 current.onmessage=({data:d})=>{
  if(trainer!==current)return;
  if(d.type==="error"){done();status(d.message);return;}
  if(d.type!=="result")return;
  candidate=d.result;
  const pct=x=>(x*100).toFixed(1)+"%";
  el("before").textContent=pct(candidate.before.accuracy)+" ("+candidate.before.correct+"/"+candidate.before.count+")";
  el("after").textContent=pct(candidate.after.accuracy)+" ("+candidate.after.correct+"/"+candidate.after.count+")";
  el("loss-before").textContent=candidate.before.loss.toFixed(3);el("loss-after").textContent=candidate.after.loss.toFixed(3);
  el("verdict").textContent=candidate.accepted?"Candidate passed the local validation gate. You may save it for this test page.":"Candidate did not improve the validation gate. The original model remains in use.";
  el("training-result").hidden=false;done();status("Training finished. Validation recordings were not used for training.");
 };
 current.postMessage({type:"train",examples:samples.filter(e=>e.mode==="keyword")});
}
el("mode").onchange=setControls;el("record").onclick=record;el("cancel-record").onclick=()=>{stopMic();status("Recording canceled; no sample saved.");};
el("load-whisper").onclick=loadWhisper;el("decode").onclick=decodePhrase;el("actual").oninput=updateWER;el("save").onclick=save;
el("discard").onclick=()=>{discard();status("Recording discarded.");};
el("train").onclick=train;
el("apply").onclick=()=>{if(!candidate?.accepted)return;const next={version:model.version,...candidate.head};try{localStorage.setItem(ADAPTER_KEY,JSON.stringify(next));adapter=next;status("Adapted research model saved on this device. Live Alfred is unchanged.");}catch{status("Could not save local adaptation.");}setControls();};
el("reset-adapter").onclick=()=>{try{localStorage.removeItem(ADAPTER_KEY);adapter=null;invalidate();status("Adapted head reset to the original model.");}catch{status("Unable to remove adaptation.");}setControls();};
el("export").onclick=()=>{try{const blob=new Blob([JSON.stringify(datasetManifest(samples))],{type:"application/json"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="alfred-private-speech-dataset.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);status("Export prepared. It contains your recordings and labels; keep it private.");}catch(e){status("Could not prepare export: "+e.message);}};
el("clear").onclick=async()=>{if(busy||trainer||!confirm("Delete all saved recordings and the local adaptation from this device?"))return;busy=true;setControls();try{await clearSamples();samples=[];localStorage.removeItem(ADAPTER_KEY);adapter=null;invalidate();status("Saved recordings and adaptation deleted.");}catch(e){status("Deletion incomplete: "+e.message);}finally{busy=false;renderSamples();}};
document.addEventListener("pointerdown",()=>{if(mic&&ctx?.state!=="running")ctx?.resume().catch(()=>{});},{capture:true,passive:true});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&(mic||starting)){stopMic();status("Microphone stopped while the page is hidden.");}});
window.addEventListener("pagehide",()=>{stopMic();discard();whisper?.terminate();trainer?.terminate();});
setControls();listSamples().then(x=>{samples=x;renderSamples();}).catch(()=>status("Private browser storage is unavailable; saving recordings may fail."));
