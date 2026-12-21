import {to16k} from './whisper-local.js';
import {analyseProsody,joinPCM,AUDITION_LINE,QUESTION_LINE,AUDITION_SEED} from './prosody-lab.mjs';
import {readReply, SentenceStream, playbackMode} from './preview-flow.mjs';
const $=id=>document.getElementById(id), A=window.AlfredPocketVoice;
const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let ctx,micCtx,stream,source,micNode,detector,silent,enabled=false,captureEpoch=0,capturePending=null,preparingVoice=null,reference,hearing,hearingReady=false,hearingPending=null,loadingHearing=null,hearingMode='',player,replyController,speechInput,epoch=0,working=false,lastSpoken='',lastSpokenAt=0,history=[],routeNote='';
const mode=$('audio-mode'),profile=$('voice-profile');
const fidelity=()=>profile.value!=='previous';
const expressive=()=>profile.value==='expressive'||profile.value==='studio';
const studio=()=>profile.value==='studio';
const rapid=()=>profile.value==='rapid'||profile.value==='expressive';
const labelProfile=p=>({expressive:'05 expressive',studio:'05 studio',rapid:'04B recording match',recording:'03 recording match',previous:'02B previous'})[p];
const auditions=new Map();let lastAnalysis=null;
const lockControls=locked=>{mode.disabled=locked;profile.disabled=locked||!!backgroundTask;};
const referenceWindow=()=>fidelity()?{startSeconds:15.44,durationSeconds:9.36}:{};
try{mode.value=localStorage.getItem('alfred-preview-audio-mode')||(ios?'clear':'duplex');}catch{mode.value=ios?'clear':'duplex';}
const clearMode=()=>mode.value==='clear';
mode.onchange=()=>{try{localStorage.setItem('alfred-preview-audio-mode',mode.value)}catch{};if(!working)resetState();};
const audioSession=kind=>playbackMode(navigator.audioSession,kind);
const setState=(phase,title,detail='')=>{document.body.dataset.phase=phase;$('state').textContent=title;$('detail').textContent=detail;};
function entry(role,text){const wrap=document.createElement('div');wrap.className='entry '+(role==='You'?'user':'');const label=document.createElement('b');label.textContent=role;const body=document.createElement('span');body.textContent=text;wrap.append(label,body);$('chat').append(wrap);$('chat').scrollTop=$('chat').scrollHeight;return body;}
// The actual browser benchmark was slower with four threads. The validated
// single-thread runtime is the default; threaded inference is opt-in research.
const query=new URLSearchParams(location.search),trialThreads=query.get('runtime')==='fast',twoThreads=query.get('runtime')==='two';
if(query.get('profile')==='03')profile.value='recording';
if(query.get('profile')==='04')profile.value='rapid';
if(query.get('profile')==='studio'&&!ios)profile.value='studio';
const workerArgs=()=> (twoThreads?'previewSafe=1&threads=2':trialThreads?'previewFast=1':'previewSafe=1')+(fidelity()?'&fidelity=1':'')+(rapid()||studio()?'&fastStart=1':'')+(query.get('batch')==='wide'?'&wideBatch=1':'')+(expressive()?'&expressive=1':'')+(studio()?'&studio=1':'');
function createEngine(){return new A.PocketEngine({
 makeWorker:()=>new Worker('./inference-worker.js?v=66&'+workerArgs()),
 makeCompatibilityWorker:(trialThreads||twoThreads)?()=>new Worker('./inference-worker.js?v=66&previewSafe=1'+(fidelity()?'&fidelity=1':'')+(rapid()||studio()?'&fastStart=1':'')+(expressive()?'&expressive=1':'')+(studio()?'&studio=1':'')):null,
 onStatus:s=>{if(s.includes('ONNX Runtime initialized'))$('runtime').textContent=s.match(/\(([^)]+)\)/)?.[1]||s;if(s.startsWith('Retrying the same model'))$('runtime').textContent='Compatibility retry';if(!player&&!reference)setState('load','Preparing original voice',s);}
});}
let engine=createEngine();
profile.onchange=async()=>{profile.disabled=true;try{await stop();engine.break(Error('Voice comparison changed'));engine=createEngine();reference=null;$('runtime').textContent='—';$('total').textContent='—';$('tts').textContent='—';$('gaps').textContent='—';$('pace').textContent='—';$('startup').textContent='—';$('conditioning').textContent='—';setState('idle','Voice selected',studio()?(ios?'Studio is a large memory-intensive trial. Tap Test to try it. If Safari reloads, reopen this preview to return to 05.':'Studio full precision is a large experimental model. Tap Test to load it.'):fidelity()?'Recording-match voice, unprocessed playback.':'Previous clarity & speed candidate 02B.');}finally{lockControls(false);}if(rapid())void preload();};
async function audio(){if(!ctx||ctx.state==='closed')ctx=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});await ctx.resume();if(ctx.state!=='running')throw Error('Audio is locked. Tap Start or Test again.');return ctx;}
let preloadStarted=null,backgroundTask=null;
async function warm(){
 if(reference&&engine.readyDigest===reference.digest)return;
 if(preparingVoice)return preparingVoice;
 const current=engine,window=referenceWindow(),normalize=fidelity(),fast=rapid()||studio();
 const started=performance.now();
 const task=(async()=>{
  const [r]=await Promise.all([A.loadReference({readVoices:async()=>[],readBundled:()=>A.loadBundledWindow({...window,normalize,offlineDecode:fast})}),current.prepare()]);
  if(current!==engine)throw Error('Voice profile changed');
  await current.warm(r);if(current!==engine)throw Error('Voice profile changed');
  reference=r;$('startup').textContent=Math.round(performance.now()-started)+' ms';$('conditioning').textContent=current.startupMetrics?.conditioningMs+' ms'+(current.startupMetrics?.cached?' (cached)':'');
 })();
 preparingVoice=task;try{await task;}finally{if(preparingVoice===task)preparingVoice=null;}
}
async function preload(){
 if(!rapid()||backgroundTask)return backgroundTask;preloadStarted=performance.now();profile.disabled=true;
 const task=(async()=>{try{
  setState('load','Preparing Alfred in the background','Voice loading now; no microphone access until you press Start.');
  await warm();if(!working&&!enabled)setState('idle','Voice ready','Tap Start to talk, or test the voice now.');
  // Separate heavy allocations on iOS. Start hearing only after voice is ready;
  // never request microphone permission during background preparation.
  if(!working&&!enabled&&rapid()){await initHearing();if(!working&&!enabled)setState('idle','Ready','Voice and hearing preloaded. Tap Start to talk.');}
 }catch(e){if(!working&&!enabled)setState('error','Preparation needs attention','Tap Start or Test to retry. '+e.message);}
 finally{if(!working&&!enabled)profile.disabled=false;}})();
 backgroundTask=task;try{await task;}finally{if(backgroundTask===task)backgroundTask=null;if(!working)profile.disabled=false;}
}
async function initHearing(){
 if(hearingReady)return;if(loadingHearing)return loadingHearing;
 const load=async(name)=>{hearing?.terminate();const worker=hearing=new Worker(name==='Moonshine'?'./fast-hearing-worker.mjs':'./whisper-trial-worker.js',{type:'module'});hearingMode=name;
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(name+' model load timed out')),180000);worker.onmessage=({data})=>{if(data.type==='ready'){clearTimeout(timer);resolve()}else if(data.type==='error'){clearTimeout(timer);reject(Error(data.message))}else if(data.type==='progress')$('partial').textContent='Preparing '+name+' '+(Number.isFinite(data.progress)?Math.round(data.progress)+'%':data.status||'');};worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message||'Hearing worker failed'))};worker.postMessage({type:'load'});});
  worker.onmessage=({data})=>{if(!hearingPending)return;const job=hearingPending;hearingPending=null;clearTimeout(job.timer);if(data.type==='result')job.resolve(data);else job.reject(Error(data.message||'Transcription failed'));};
  worker.onerror=e=>{const job=hearingPending;hearingPending=null;if(job){clearTimeout(job.timer);job.reject(Error(e.message||'Hearing worker failed'))}hearingReady=false;};
  hearingReady=true;$('partial').textContent=name+' ready — microphone audio stays on this device';
 };
 const task=(async()=>{try{await load('Moonshine')}catch(e){$('partial').textContent='Moonshine unavailable; loading local Whisper…';await load('Whisper')}})();loadingHearing=task;try{await task;}finally{loadingHearing=null;}
}
function recognize(frames,rate){if(!hearingReady||hearingPending)return Promise.reject(Error('Hearing model busy'));const samples=new Float32Array(frames.reduce((n,f)=>n+f.length,0));let off=0;for(const f of frames){samples.set(f,off);off+=f.length}const pcm=to16k(samples,rate);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{hearingPending=null;hearingReady=false;hearing?.terminate();reject(Error('Transcription timed out'))},30000);hearingPending={resolve,reject,timer};hearing.postMessage({type:'transcribe',audio:pcm},[pcm.buffer]);});}
function stopOutput(){epoch++;replyController?.abort();speechInput?.cancel();engine.cancel();player?.cancel();player=null;working=false;$('interrupt').disabled=true;}
function resetState(){if(enabled&&stream)setState('listen','Listening',clearMode()?'Speak naturally. Clear speaker mode pauses the mic only during replies.':'Speak naturally. Say “Alfred, wait” to interrupt.');else if(enabled)setState('load','Reconnecting microphone','Automatically resuming listening…');else setState('idle','Ready','Start the conversation or type a message.');}
async function releaseCapture(){
 captureEpoch++;const old=micCtx;micCtx=null;stream?.getTracks().forEach(t=>t.stop());stream=null;
 try{source?.disconnect();micNode?.disconnect();silent?.disconnect()}catch{}
 source=null;micNode=null;silent=null;detector?.reset();detector=null;
 if(old&&old.state!=='closed')await old.close().catch(()=>{});
}
async function attachCapture(){
 if(!enabled||stream)return;if(capturePending){await capturePending;if(!enabled||stream)return;}
 const own=++captureEpoch;
 const task=(async()=>{
  audioSession('play-and-record');
  const input=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
  if(!enabled||own!==captureEpoch){input.getTracks().forEach(t=>t.stop());return;}
  stream=input;micCtx=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});const current=micCtx;await current.resume();
  if(!enabled||own!==captureEpoch)return;
  detector=createUtteranceDetector(current.sampleRate,{snappy:true});source=current.createMediaStreamSource(input);silent=current.createGain();silent.gain.value=0;
  function frame(pcm){if(!enabled||own!==captureEpoch||!detector||!hearingReady)return;const frames=detector.push(pcm,{interrupting:working});if(frames)void onFrames(frames,current.sampleRate,performance.now()-detector.lastQuietSeconds*1000);}
  try{await current.audioWorklet.addModule('./AlfredMicWorklet.js');if(!enabled||own!==captureEpoch)return;micNode=new AudioWorkletNode(current,'alfred-mic',{processorOptions:{frameSize:1024}});micNode.port.onmessage=e=>frame(e.data);}
  catch{if(!enabled||own!==captureEpoch)return;micNode=current.createScriptProcessor(1024,1,1);micNode.onaudioprocess=e=>frame(new Float32Array(e.inputBuffer.getChannelData(0)));}
  source.connect(micNode);micNode.connect(silent);silent.connect(current.destination);
 })();
 capturePending=task;try{await task;}finally{if(capturePending===task)capturePending=null;}
}
async function ensureQuietOutput(){if(clearMode()||!enabled){await releaseCapture();audioSession('playback');}await audio();}
async function resumeListening(id){
 if(id!==epoch)return;
 if(enabled&&!stream){try{resetState();await attachCapture();}catch(e){enabled=false;$('start').disabled=false;$('stop').disabled=true;setState('error','Microphone needs permission','Tap Start conversation to resume. '+e.message);return;}}
 if(id===epoch)resetState();
}
async function waitEngine(id){for(let i=0;engine.pending&&id===epoch&&i<100;i++)await new Promise(r=>setTimeout(r,30));if(engine.pending&&id===epoch)throw Error('Voice cancellation is still completing. Try once more.');}
async function speakInput(input,id,turnStart,voiceTest=false){
 await warm();await waitEngine(id);if(id!==epoch)return;
 const started=performance.now();let firstStart=null,genMs=0,audioSeconds=0,played=false;const captured=[];let capturedSamples=0;const selected=profile.value;
 const p=new A.StreamPlayer(ctx,{adaptive:true,paceAware:true,lead:.12,prebuffer:.48,clarity:!fidelity(),raw:fidelity(),onFirst:at=>{if(id!==epoch)return;const audible=performance.now()+Math.max(0,at-ctx.currentTime)*1000;$('tts').textContent=Math.round(audible-(firstStart??started))+' ms';$('total').textContent=Math.round(audible-turnStart)+' ms';setState('speak','Speaking','Original voice • '+(clearMode()?'clear speaker':'live microphone'));}});
 player=p;
 try{
  for(let line=await input.next();line&&id===epoch;line=await input.next()){
   if(firstStart===null)firstStart=performance.now();lastSpoken=input.text;lastSpokenAt=Date.now();
   p.beginSegment();
   const result=await engine.generate(window.AlfredSpokenText?AlfredSpokenText(line):line,(pcm,m)=>{if(id===epoch){p.push(pcm,m);if(voiceTest&&capturedSamples+pcm.length<=24_000*30){captured.push(new Float32Array(pcm));capturedSamples+=pcm.length;}else if(voiceTest)capturedSamples=Infinity;}},{auditionSeed:voiceTest?AUDITION_SEED:undefined});
   if(id!==epoch)return;if(!result.ok)throw Error('Original voice did not finish.');
   p.endSegment();genMs+=result.generatedMs;audioSeconds+=result.audioSeconds;played=true;
  }
  if(id!==epoch)return;
  if(!played||!await p.drain())throw Error('Original voice produced no playable audio.');
  if(id!==epoch)return;$('gaps').textContent=String(p.underruns);$('pace').textContent=(audioSeconds/(genMs/1000)).toFixed(2)+'×';lastSpokenAt=Date.now();if(voiceTest&&Number.isFinite(capturedSamples)){const pcm=joinPCM(captured);if(pcm){const key=selected+'|'+input.text;const generated=analyseProsody(pcm),original=analyseProsody(reference.pcm);auditions.set(key,{pcm,selected,text:input.text,generated,original});if(auditions.size>8)auditions.delete(auditions.keys().next().value);renderAudition(key);}}
 }finally{if(id!==epoch)p.cancel();if(player===p)player=null;}
}
async function run(text,voiceTest=false,turnStart=performance.now()){
 text=text.trim();if(!text||working)return;working=true;$('interrupt').disabled=false;lockControls(true);const id=++epoch;
 $('total').textContent='—';$('tts').textContent='—';$('gaps').textContent='—';$('pace').textContent='—';
 const input=new A.SpeechInput();speechInput=input;
 try{
  await ensureQuietOutput();if(id!==epoch)return;
  if(voiceTest){entry('Alfred · voice sample',text);input.push(text);input.seal();setState('load','Generating speech','Original recording conditioned neural voice.');await speakInput(input,id,turnStart,true);}
  else {
   entry('You',text);const output=entry('Alfred','');setState('think','Thinking','Preparing Alfred’s reply…');
   replyController=new AbortController();
   const producer=(async()=>{
    try{
     const segmenter=fidelity()?null:new SentenceStream(v=>input.push(v));
     const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({history:history.slice(-8),message:text,stream:true,rapid:rapid(),expressive:expressive()}),signal:replyController.signal});
     const answer=await readReply(response,full=>{if(id===epoch){output.textContent=full;segmenter?.update(full);}});
     if(id!==epoch)return;if(segmenter)segmenter.finish(answer);else input.push(answer);output.textContent=answer;history.push({role:'user',content:text},{role:'assistant',content:answer});history=history.slice(-16);
    }finally{input.seal();}
   })();
   await Promise.all([producer,speakInput(input,id,turnStart)]);
  }
  if(id===epoch)await resumeListening(id);
 }catch(e){if(id===epoch){replyController?.abort();input.cancel();engine.cancel();player?.cancel();await resumeListening(id);setState('error','Preview needs attention',e.message);}}
 finally{if(id===epoch){working=false;lockControls(false);$('interrupt').disabled=true;speechInput=null;if(rapid()&&!enabled&&!hearingReady&&!loadingHearing)void initHearing().catch(()=>{});}}
}
async function onFrames(frames,rate,turnStart){
 if(!enabled||!hearingReady||hearingPending)return;const t=performance.now(),wasWorking=working;
 try{
  if(!wasWorking)setState('think','Transcribing',hearingMode+' • local microphone audio');
  const r=await recognize(frames,rate);if(!enabled)return;$('stt').textContent=Math.round(performance.now()-t)+' ms';
  const d=classifyAlfredTurn(r.text,{protectedPlayback:wasWorking||working,recentPlayback:Date.now()-lastSpokenAt<2500,spoken:[lastSpoken]});
  $('partial').textContent=r.text?'Heard: '+r.text:'';
  if(d.action==='pause'){stopOutput();lockControls(false);await resumeListening(epoch);}
  else if(d.action==='submit'){if(working)stopOutput();await run(d.text,false,turnStart)}
  else if(!working)resetState();
 }catch(e){if(enabled)setState('error','Hearing issue',e.message);}
}
async function start(){
 if(enabled||working)return;$('start').disabled=true;lockControls(true);enabled=true;$('stop').disabled=false;
 try{await audio();if(!navigator.mediaDevices?.getUserMedia)throw Error('Microphone unavailable. Open preview in Safari.');
  await attachCapture();if(!enabled)return;
  // Preload both models before accepting speech; avoid simultaneous peak memory on iPhone.
  await warm();if(!enabled)return;
  setState('load','Preparing local hearing','Loading the on-device recognition model…');await initHearing();if(!enabled)return;resetState();
 }catch(e){await stop();setState('error','Unable to start microphone',e.message);}
 finally{$('start').disabled=enabled;lockControls(false);}
}
async function stop(){enabled=false;stopOutput();await releaseCapture();audioSession('playback');$('start').disabled=false;$('stop').disabled=true;lockControls(false);resetState();}
$('start').onclick=start;$('stop').onclick=stop;
$('interrupt').onclick=async()=>{stopOutput();lockControls(false);await resumeListening(epoch);};

function summary(v){if(!v)return 'No stable measurements';return (v.medianHz?Math.round(v.medianHz)+' Hz median, '+v.pitchRangeST.toFixed(1)+' semitones range':'Pitch unavailable')+' • '+Math.round(v.quietFraction*100)+'% quiet • '+v.duration.toFixed(2)+' s';}
function renderAudition(key){lastAnalysis=key;const a=auditions.get(key);if(!a)return;$('acoustic-result').textContent=labelProfile(a.selected)+': '+summary(a.generated);$('acoustic-reference').textContent='Reference: '+summary(a.original);const select=$('auditions');select.replaceChildren();for(const [k,v] of auditions){const opt=document.createElement('option');opt.value=k;opt.textContent=labelProfile(v.selected)+' · '+v.text;select.append(opt);}select.value=key;$('replay').disabled=false;}
$('auditions').onchange=e=>renderAudition(e.target.value);
$('replay').onclick=async()=>{const a=auditions.get($('auditions').value);if(!a||working)return;working=true;lockControls(true);$('interrupt').disabled=false;const id=++epoch;try{await ensureQuietOutput();if(id!==epoch)return;const p=player=new A.StreamPlayer(ctx,{lead:.08,prebuffer:.05,raw:a.selected!=='previous',clarity:a.selected==='previous'});setState('speak','Replaying generated sample',labelProfile(a.selected)+' — previously generated PCM, no new model request.');p.push(a.pcm);await p.drain();if(id===epoch)await resumeListening(id);}catch(e){if(id===epoch)setState('error','Playback issue',e.message);}finally{if(id===epoch){working=false;lockControls(false);$('interrupt').disabled=true;player=null;}}};
$('test').onclick=()=>run($('sample').value==='question'?QUESTION_LINE:AUDITION_LINE,true);

$('source').onclick=async()=>{if(working)return;working=true;lockControls(true);$('interrupt').disabled=false;const id=++epoch;try{await ensureQuietOutput();const recording=await A.loadBundledWindow(referenceWindow());if(id!==epoch)return;const p=player=new A.StreamPlayer(ctx,{lead:.08,prebuffer:.05,raw:true});setState('speak','Original recording','Reference audio, not generated speech.');p.push(recording);await p.drain();if(id===epoch)await resumeListening(id);}catch(e){if(id===epoch)setState('error','Reference unavailable',e.message);}finally{if(id===epoch){working=false;lockControls(false);$('interrupt').disabled=true;player=null;}}};
$('form').onsubmit=e=>{e.preventDefault();const v=$('msg').value;if(v.trim()&&!working){$('msg').value='';void run(v);}};
window.addEventListener('pagehide',()=>{void stop();});
if(rapid())void preload();
