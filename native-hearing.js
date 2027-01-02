// Local-native recognition is fail-closed. The separate Apple system
// speech route requires explicit opt-in because processing is not guaranteed local.
(function(root){
"use strict";
const LANG="en-US", OPTIONS={langs:[LANG],processLocally:true};
const INTERIM_SOFT_COMMIT_MS=750;
const CONFIRMED_END_MS=350;
const HIGH_CONFIDENCE_END_MS=250,PRE_END_STABLE_MS=200;
const NATURAL_SILENCE_MS=3000;
const INITIATIVE_QUIET_MS=1200;
const BARGE_CONFIRM_MS=120;
function selectMode(scope=root,search="",hybrid=false){
 if(hybrid)return "browser";
 const q=new URLSearchParams(search);
 if(q.get("native")==="0")return "browser";
 if(q.get("native")==="1")return q.get("apple")==="1"?"apple":"native";
 if(q.get("apple")==="0")return "browser";
 let consent=false;try{consent=scope.localStorage.getItem("alfred-apple-speech-consent-v1")==="on"}catch{}
 const ios=/iPhone|iPad|iPod/i.test(scope.navigator?.userAgent||"")||(scope.navigator?.platform==="MacIntel"&&scope.navigator?.maxTouchPoints>1);
 return typeof scope.webkitSpeechRecognition==="function"&&(ios||consent)?"apple":"browser";
}
async function probe(scope=root,report=()=>{}){
 report({speechRecognition:typeof scope.SpeechRecognition==="function",webkitSpeechRecognition:typeof scope.webkitSpeechRecognition==="function",availableResult:null,processLocally:"pending"});
 const SR=scope.SpeechRecognition||scope.webkitSpeechRecognition;
 if(typeof SR!=="function"){report({processLocally:"fallback"});return {state:"unsupported",reason:"Native speech recognition is not exposed in this browser."};}
 try{
  const r=new SR();
  if(!("processLocally" in r)||typeof SR.available!=="function"){report({processLocally:"fallback"});return {state:"unsupported",reason:"This browser cannot guarantee local native speech recognition."};}
  r.processLocally=true;
  if(r.processLocally!==true){report({processLocally:"fallback"});return {state:"unsupported",reason:"Local-only recognition could not be enabled."};}
  report({processLocally:"succeeded"});
  const state=await SR.available(OPTIONS);report({availableResult:state});
  if(state==="available")return {state,SR};
  if(state==="downloadable"&&typeof SR.install==="function")return {state,SR};
  return {state:"unsupported",reason:"Native local English recognition is not ready ("+String(state)+")."};
 }catch(e){report({processLocally:"error",capabilityError:String(e?.name||"Error")});return {state:"unsupported",reason:"Native local recognition capability check failed."};}
}
// Capability detection never starts or constructs the system recognizer.
function probeApple(scope=root,report=()=>{}){
 const SR=scope.webkitSpeechRecognition;
 report({speechRecognition:typeof scope.SpeechRecognition==="function",webkitSpeechRecognition:typeof SR==="function",availableResult:null,processLocally:"not-enforced",speechProcessing:"system-may-be-remote"});
 if(typeof SR!=="function")return {state:"unsupported",reason:"Apple system speech recognition is not exposed in this browser."};
 return {state:"available",SR,policy:"apple-system"};
}
async function install(SR){return typeof SR?.install==="function"&&await SR.install(OPTIONS)===true;}
function create({SR,route,respond,allowSystemRecognition=false,keepMicOpen=false,adaptiveEndpoint=false,realtimeEndpoint=false,ultraEndpoint=false,soundEndpoint=false,immediateListening=false,liveDuplex=false,continuousRecovery=false,fastBarge=false,onInterim=()=>{},onActivity=()=>{},canFastCommit=()=>false,canReadOnlyCommit=()=>false,onInterrupt=()=>{},isBusy=()=>false,visible=()=>true,onStatus=()=>{},onFault=()=>{},onDebug=()=>{},isEcho=()=>false,isBargeEcho=isEcho,now=()=>root.performance?.now?.()??Date.now(),delay=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id)}){
 const continuous=allowSystemRecognition===true&&keepMicOpen===true;
 const overlapRecovery=continuous&&liveDuplex&&continuousRecovery;
 let live=false,current=null,timer=null,watchdog=null,soft=null,captureDrain=null,empty=0,epoch=0,interim="",changedAt=null,speechEnd=null,endSource=null,committedAt=null,acceptedAt=null,stages={},state="IDLE",speechActive=false,listeningSince=null,lastActivity=null,quietUntil=0,audioReady=false,exclusive=false,voiceEndpoint=null,voicedMeasured=false;
 const captureVerified=continuous&&immediateListening;
 const emit=(patch={})=>onDebug({state,hasInterim:!!interim,speechActive,...patch});
 const setState=value=>{state=value;emit();};
 const cancelSoft=()=>{if(soft!==null)cancel(soft);soft=null;};
 const clearInterim=()=>{cancelSoft();interim="";changedAt=null;speechEnd=null;endSource=null;speechActive=false;};
 function markStage(stage,at=now()){
  if(!live||acceptedAt===null||!["payloadReadyMs","requestStartMs","responseHeadersMs","firstTextMs","firstPhraseMs","voiceReadyMs","firstSynthesisMs","firstPCMms"].includes(stage)||Object.hasOwn(stages,stage))return;
  stages[stage]=Math.max(0,Math.round(at-acceptedAt));emit({turnTiming:{...stages}});
 }
 function markAudio(at=now()){
  if(!live||(state!=="PROCESSING"&&state!=="SPEAKING"))return;
  const patch=committedAt===null?{}:{latencyMs:Math.max(0,Math.round(at-committedAt)),turnTiming:{...stages,commitToAudioMs:Math.max(0,Math.round(at-acceptedAt))}};
  committedAt=null;acceptedAt=null;state="SPEAKING";emit(patch);
 }
 function markVoiced(at=now()){
  if(!live||voiceEndpoint===null||voicedMeasured||(state!=="SPEAKING"&&state!=="PROCESSING"))return;
  voicedMeasured=true;emit({firstVoicedEstimateMs:Math.max(0,Math.round(at-voiceEndpoint))});
 }
 function canInitiate(){return live&&visible()&&state==="LISTENING"&&(!captureVerified||audioReady)&&!interim&&!speechActive&&!isBusy()&&lastActivity!==null&&now()-lastActivity>=INITIATIVE_QUIET_MS;}
 function resumeListening(ms=240){
  if(!live)return;
  voiceEndpoint=null;voicedMeasured=false;
  if(continuous&&current){if(state==="PROCESSING"||state==="SPEAKING")quietUntil=now()+(overlapRecovery?0:350);clearInterim();lastActivity=now();setState("LISTENING");onStatus("Native hearing · listening");}
  else if(overlapRecovery&&timer!==null)setState("IDLE");
  else later(ms);
 }
 function pauseRecognition(){if(continuous&&current)clearInterim();else retire();}
 async function runExclusive(play){if(!canInitiate())return false;const token=epoch;exclusive=true;pauseRecognition();setState("PROCESSING");try{return await play();}finally{if(live&&epoch===token){exclusive=false;resumeListening();}}}
 function interrupt(){if(!live||(state!=="SPEAKING"&&!(continuous&&liveDuplex&&state==="PROCESSING")))return false;epoch++;exclusive=false;committedAt=null;acceptedAt=null;pauseRecognition();resumeListening(0);return true;}
 const clear=()=>{if(timer!==null)cancel(timer);timer=null;if(watchdog!==null)cancel(watchdog);watchdog=null;};
 function retire(){if(captureDrain!==null)cancel(captureDrain);captureDrain=null;audioReady=false;clearInterim();const r=current;current=null;if(watchdog!==null)cancel(watchdog);watchdog=null;if(r)try{r.abort();}catch{}}
 function stop(){live=false;epoch++;clear();retire();committedAt=null;acceptedAt=null;quietUntil=0;exclusive=false;voiceEndpoint=null;voicedMeasured=false;setState("IDLE");}
 function fault(reason){stop();onFault(reason);}
 function later(ms=240,overlap=false){
  if(!live)return;if(!overlap)setState("IDLE");
  if(timer!==null)cancel(timer);
  timer=delay(()=>{timer=null;if(!live)return;if(!visible()){stop();return;}if(isBusy()&&!overlap){later(250);return;}open();},ms);
 }
 function open(){
  if(!live||!visible()||current)return false;
  let r;const openingAt=now();
  try{
   r=new SR();
   if(allowSystemRecognition!==true){
    if(!("processLocally" in r))throw Error("Local-only native hearing is unavailable.");
    r.processLocally=true;if(r.processLocally!==true)throw Error("Could not enforce device-only recognition.");
   }
   r.lang=LANG;r.continuous=continuous;r.interimResults=true;r.maxAlternatives=1;
   current=r;let finalCursor=0,discardThrough=0,softHandledThrough=0,partialThrough=0,partialConfidence=0,ended=false,bargeDraft="",bargeSince=null,bargeSlot=-1,bargePending=false,captureEnded=false,initiativeStopped=false,speechStartedAt=null,firstInterimAt=null;
   const valid=()=>live&&current===r;
   const turnBusy=()=>state==="PROCESSING"||state==="SPEAKING"||isBusy();
   function captureStarted(){
    if(!valid()||!captureVerified||audioReady||captureEnded)return;
    audioReady=true;lastActivity=now();emit({captureReady:true,captureStartupMs:Math.max(0,Math.round(now()-openingAt))});
    if(state==="LISTENING")onStatus("Native hearing · listening");
   }
   // If Safari releases capture during unsolicited speech, do not speak
   // over a dead microphone. Cancel the initiative and rearm immediately.
   function lostCapture(){
    if(!valid()||!captureVerified)return false;
    captureEnded=true;audioReady=false;emit({captureReady:false});
    if(exclusive&&turnBusy()){
     retire();if(!initiativeStopped)onInterrupt();interrupt();emit({restartReason:"initiative-capture-ended"});return true;
    }
    return false;
   }
   r.onaudiostart=()=>{if(captureDrain!==null){cancel(captureDrain);captureDrain=null;}captureEnded=false;captureStarted();};
   r.onaudioend=()=>{
    if(!valid()||!captureVerified)return;
    captureEnded=true;audioReady=false;emit({captureReady:false});
    if(overlapRecovery&&!exclusive){
     if(captureDrain!==null)cancel(captureDrain);
     captureDrain=delay(()=>{captureDrain=null;if(valid()&&captureEnded)emptyCycle("Native hearing stopped after repeated capture losses.",80,true);},180);
     return;
    }
    if(!exclusive||!turnBusy()||initiativeStopped)return;
    // Safari may deliver a final result after audioend but before end.
    // Silence the greeting immediately, retain its echo gate for that
    // result, and rearm on end (or on a short bounded drain timeout).
    initiativeStopped=true;epoch++;onInterrupt();
    captureDrain=delay(()=>{captureDrain=null;if(valid())lostCapture();},180);
   };
   watchdog=delay(()=>{if(valid())fault("Native hearing did not start. Use the local browser fallback.");},5000);
   listeningSince=null;
   // Normal silence is not a microphone failure. Only rapid empty cycles
   // or a recognizer stuck while speech is active consume the retry budget.
   function emptyCycle(reason,ms,stalled=false){
    const healthy=!stalled&&listeningSince!==null&&now()-listeningSince>=NATURAL_SILENCE_MS&&!speechActive&&!interim;
    retire();
    empty=healthy?0:empty+1;
    if(empty>=3){fault(reason);return;}
    const overlap=overlapRecovery&&!exclusive&&(state==="PROCESSING"||state==="SPEAKING");
    emit({restartReason:healthy?"quiet": "empty",rapidRetries:empty,overlapRecovery:overlap});later(ms,overlap);
   }
   r.onstart=()=>{if(!valid())return;listeningSince=now();lastActivity=listeningSince;if(watchdog!==null)cancel(watchdog);watchdog=continuous?null:delay(()=>{if(valid())emptyCycle("Native hearing stalled. Tap the mic to retry or use local browser hearing.",350,speechActive||!!interim);},45000);if(!overlapRecovery||!turnBusy())state="LISTENING";emit({captureReady:!captureVerified||audioReady,recognizerStartupMs:Math.max(0,Math.round(listeningSince-openingAt))});onStatus(state==="PROCESSING"||state==="SPEAKING"?"Native hearing · responding, microphone reconnecting":captureVerified&&!audioReady?"Native hearing · waiting for microphone":"Native hearing · listening");};
   r.onspeechstart=()=>{captureStarted();if(valid()&&!turnBusy()){speechEnd=null;endSource=null;speechActive=true;lastActivity=now();speechStartedAt=lastActivity;firstInterimAt=null;cancelSoft();onActivity();emit();onStatus("Native hearing · speech detected");}};
   r.onspeechend=()=>{if(valid()&&!turnBusy()){speechEnd=now();endSource="speechend";speechActive=false;lastActivity=speechEnd;cancelSoft();emit();scheduleSoft();}};
   // Some Apple sessions deliver soundend without speechend. Only use
   // this weaker evidence for stable, near-certain, exact read-only turns.
   // New sound or speech invalidates the timer; every other turn awaits final.
   r.onsoundstart=()=>{if(valid()&&!turnBusy()&&endSource==="soundend"){speechEnd=null;endSource=null;speechActive=true;cancelSoft();}};
   r.onsoundend=()=>{
    if(!soundEndpoint||!continuous||!valid()||turnBusy()||endSource==="speechend"||bargePending||!interim||partialConfidence<.99||changedAt===null||now()-changedAt<350||!(canFastCommit(interim)||canReadOnlyCommit(interim)))return;
    speechEnd=now();endSource="soundend";speechActive=false;lastActivity=speechEnd;cancelSoft();emit();scheduleSoft();
   };
   function scheduleSoft(){
    // A stable partial can precede a pause within a sentence. Respect
    // an explicit speech-start until final/end/speech-end arrives.
    if(speechActive||!interim||soft!==null)return;
    // Continuous Apple speech stays final-only except exact, non-actionable
    // local acknowledgments after an explicit speech-end event.
    const readOnly=continuous&&ultraEndpoint&&adaptiveEndpoint&&speechEnd!==null&&!bargePending&&partialConfidence>=.99&&changedAt!==null&&speechEnd-changedAt>=350&&canReadOnlyCommit(interim);
    const exact=!!(speechEnd!==null&&!bargePending&&(!continuous||partialConfidence>=.85)&&(canFastCommit(interim)||readOnly));
    if(continuous&&!exact)return;
    const complete=speechEnd!==null&&/[?!]$/.test(interim)&&!/(?:\b(?:and|or|but|because|to|the|a|an|if|when|with)|[,;:])[?!]$/i.test(interim);
    // Only a very confident, unchanged, non-actionable acknowledgment gets
    // the shorter threshold. Never accelerate an open-ended quiet request.
    const ultra=adaptiveEndpoint&&continuous&&exact&&partialConfidence>=.95&&
      changedAt!==null&&speechEnd-changedAt>=PRE_END_STABLE_MS;
    const proven=ultraEndpoint&&ultra&&partialConfidence>=.99&&speechEnd-changedAt>=350;
    const wait=endSource==="soundend"?200:ultra?(proven?100:realtimeEndpoint&&speechEnd-changedAt>=250?150:HIGH_CONFIDENCE_END_MS):exact||complete?CONFIRMED_END_MS:INTERIM_SOFT_COMMIT_MS;
    const stableSince=Math.max(changedAt??now(),speechEnd??-Infinity);
    soft=delay(()=>{
     soft=null;if(!valid()||speechActive||turnBusy())return;
     if(continuous){if(endSource==="soundend"&&(partialConfidence<.99||changedAt===null||speechEnd-changedAt<350))return;if(speechEnd===null||bargePending||partialConfidence<.85||!(canFastCommit(interim)||(readOnly&&partialConfidence>=.99&&canReadOnlyCommit(interim))))return;softHandledThrough=partialThrough;discardThrough=Math.max(discardThrough,partialThrough);}
     commit(interim,endSource==="soundend"?"verified-quiet-end":proven?"ultra-confidence-end":ultra?"high-confidence-end":exact||complete?"confirmed-end":"interim");
    },Math.max(0,wait-(now()-stableSince)));
   }
   function commit(text,reason){
    if(!valid()||turnBusy()||!text.trim())return;
    if(isEcho(text)){if(ended)retire();else pauseRecognition();resumeListening();return;}
    const endpoint=speechEnd??changedAt??now(),endpointSource=speechEnd!==null?(endSource||"speechend"):changedAt!==null?"last-transcript-change":"commit-estimate";
    empty=0;const token=epoch;if(ended)retire();else pauseRecognition();
    const routeStart=now();let accepted;try{accepted=route(text.trim());}catch{fault("Native transcript routing failed.");return;}
    if(typeof accepted!=="string"||!accepted.trim()){resumeListening();return;}
    const transcriptRouteMs=Math.max(0,Math.round(now()-routeStart));
    const speechToInterimMs=speechStartedAt!==null&&firstInterimAt!==null?Math.max(0,Math.round(firstInterimAt-speechStartedAt)):null;
    speechStartedAt=null;firstInterimAt=null;
    if(captureVerified)onActivity();
    committedAt=endpoint;voiceEndpoint=endpoint;voicedMeasured=false;acceptedAt=now();stages={};state="PROCESSING";emit({commitReason:reason,endpointSource,recognitionMs:Math.max(0,Math.round(acceptedAt-endpoint)),latencyMs:null,turnTiming:{},transcriptRouteMs,speechToInterimMs});
    onStatus("Native hearing · responding");
    Promise.resolve().then(()=>{if(live&&epoch===token)return respond(accepted.trim());}).catch(()=>{}).finally(()=>{if(live&&epoch===token){committedAt=null;acceptedAt=null;resumeListening();}});
   }
   r.onresult=event=>{
    if(!valid())return;
    captureStarted();
    if(continuous){
     // Continuous Web Speech results include all earlier final segments.
     // Advance past handled results, and discard playback-era interim slots
     // even if their final result arrives after Alfred has finished speaking.
     discardThrough=Math.max(finalCursor,Math.min(discardThrough,event.results.length));
     softHandledThrough=Math.min(softHandledThrough,event.results.length);
     const first=Math.max(finalCursor,softHandledThrough);
     let end=finalCursor;
     while(end<event.results.length&&event.results[end].isFinal)end++;
     const read=(from,to)=>Array.from({length:Math.max(0,to-from)},(_,i)=>String(event.results[from+i][0]?.transcript||"").trim()).join(" ").trim();
     const start=Math.max(first,discardThrough);
     const text=read(start,end);
     finalCursor=end;
     if(state==="SPEAKING"||(liveDuplex&&state==="PROCESSING")){
      // Do not use discardThrough for interruption detection: the same
      // interim slot may later become a genuine user final transcript.
      const candidate=read(first,event.results.length);
      const control=isStopPhrase(candidate);
      const finalCandidate=first<end&&end===event.results.length;
      const eligible=!!candidate&&!isBargeEcho(candidate)&&(control||clearInterruption(candidate)||(captureVerified&&exclusive&&canFastCommit(candidate)));
      if(!eligible){bargeDraft="";bargeSince=null;bargeSlot=-1;discardThrough=Math.max(discardThrough,event.results.length);return;}
      // Accept clear final speech or short explicit controls immediately.
      // Otherwise require a stable or extended non-echo interim for 120ms.
      const norm=words(candidate).join(" ");
      if(bargeSlot!==first||!bargeDraft||!(norm===bargeDraft||norm.startsWith(bargeDraft+" "))){
       bargeSince=now();bargeSlot=first;
      }
      bargeDraft=norm;
      const strongBarge=ultraEndpoint&&words(candidate).length>=3&&Array.from({length:event.results.length-first},(_,i)=>Number(event.results[first+i][0]?.confidence)||0).every(c=>c>=.99);
      if(!control&&!finalCandidate&&now()-(bargeSince??now())<(strongBarge?(fastBarge&&/^(?:alfred|actually|wait|no|stop|hold)\b/.test(norm)?40:80):BARGE_CONFIRM_MS)){discardThrough=Math.max(discardThrough,event.results.length);return;}
      const bargeMs=Math.max(0,Math.round(now()-(bargeSince??now()))),interruptedState=state;
      if(!initiativeStopped)onInterrupt();initiativeStopped=false;if(captureDrain!==null)cancel(captureDrain);captureDrain=null;interrupt();quietUntil=0;emit({bargeConfirmMs:bargeMs,interruptedState});
      bargeDraft="";bargeSince=null;bargeSlot=-1;
      // Restore just this interruption slot so the final words can route
      // once, rather than requiring the user to repeat them.
      discardThrough=finalCandidate?end:first;
      if(finalCandidate){
       if(!control){changedAt=now();commit(candidate,"barge-final");}
      }else{
       bargePending=true;interim=candidate;changedAt=now();lastActivity=changedAt;speechActive=true;onActivity();onInterim(candidate);emit({bargeIn:"interim-interrupt"});
      }
      return;
     }
     if(turnBusy()||now()<quietUntil){
      discardThrough=Math.max(discardThrough,event.results.length);return;
     }
     const previousDraft=interim,previousChange=changedAt;
     const draft=read(Math.max(end,discardThrough),event.results.length);
     partialThrough=event.results.length;
     const lastConfidence=partialConfidence;
     partialConfidence=draft?Math.min(...Array.from({length:Math.max(0,event.results.length-Math.max(end,discardThrough))},(_,i)=>Number(event.results[Math.max(end,discardThrough)+i][0]?.confidence)||0)):0;
     if(draft!==interim){cancelSoft();if(endSource==="soundend"){speechEnd=null;endSource=null;speechActive=true;}interim=draft;changedAt=now();}
     else if(adaptiveEndpoint&&((ultraEndpoint&&(lastConfidence>=.99)!==(partialConfidence>=.99))||(lastConfidence>=.95)!==(partialConfidence>=.95)||(lastConfidence>=.85)!==(partialConfidence>=.85)))cancelSoft();
     if(interim){lastActivity=now();if(draft!==previousDraft&&!isEcho(draft)){if(firstInterimAt===null&&speechStartedAt!==null)firstInterimAt=lastActivity;onActivity();onInterim(draft);}emit();}
     if(text){discardThrough=Math.max(discardThrough,event.results.length);changedAt=text===previousDraft&&previousChange!==null?previousChange:now();lastActivity=changedAt;const wasBarge=bargePending;bargePending=false;if(wasBarge&&isStopPhrase(text)){clearInterim();emit();return;}commit(text,wasBarge?"barge-final":"final");}
     else {emit();scheduleSoft();}
     return;
    }
    if(isBusy())return;
    let text="",final=true;
    for(let i=0;i<event.results.length;i++){const result=event.results[i];const part=String(result[0]?.transcript||"").trim();if(part)text+=(text?" ":"")+part;if(!result.isFinal)final=false;}
    if(!text||isEcho(text)){cancelSoft();interim="";changedAt=null;lastActivity=now();emit();return;}
    if(text!==interim){cancelSoft();interim=text;changedAt=now();lastActivity=changedAt;emit();}
    if(final){commit(text,"final");return;}
    scheduleSoft();
   };
   r.onerror=e=>{if(!valid())return;if(continuous&&["network","aborted"].includes(e.error)){if(lostCapture())return;if(turnBusy()&&!overlapRecovery){retire();return;}const reason="Native hearing stopped after repeated "+e.error+" errors. Tap the mic to retry.";onStatus("Native hearing · reconnecting");emptyCycle(reason,Math.min(1200,300*2**empty),true);return;}if(e.error==="no-speech"){if(lostCapture())return;if(continuous&&turnBusy()){if(overlapRecovery&&!exclusive)emptyCycle("Native hearing stopped after repeated ending events.",80,true);else retire();return;}emptyCycle("Native hearing stopped after repeated silence errors. Tap the mic to retry.",400);return;}fault("Native hearing stopped ("+String(e.error||"unknown") +"). Tap the mic to retry or use local browser hearing.");};
   r.onend=()=>{if(!valid())return;ended=true;if(lostCapture())return;if(continuous&&turnBusy()){if(overlapRecovery&&!exclusive)emptyCycle("Native hearing stopped after repeated ending events.",80,true);else retire();return;}if(overlapRecovery&&interim&&!isBusy()&&!(speechEnd!==null&&partialConfidence>=.95&&(canFastCommit(interim)||canReadOnlyCommit(interim)))){emptyCycle("Native hearing ended before confirming speech. Tap the mic to retry.",80,true);return;}if(interim&&!isBusy()){if(bargePending&&isStopPhrase(interim)){retire();resumeListening();return;}commit(interim,"end");return;}emptyCycle("Native hearing ended repeatedly. Tap the mic to retry or use local browser hearing.",350);};
   r.start();return true;
  }catch(e){emit(allowSystemRecognition===true?{recognitionStartError:String(e?.name||"Error")}:{processLocally:"error"});fault(e?.message||"Native hearing could not start.");return false;}
 }
 return {start(){stop();live=true;empty=0;return open();},stop,markAudio,markVoiced,markStage,canInitiate,runExclusive,interrupt,get state(){return state;},get active(){return live;},get captureReady(){return captureVerified?audioReady:state==="LISTENING";}};
}
function words(value){return String(value||"").toLowerCase().match(/[\p{L}\p{N}']+/gu)||[];}
function isStopPhrase(text){return /^(?:(?:hey )?alfred )?(?:stop(?: talking)?|wait|hold on|be quiet|pause|give me a moment|not now)$/.test(words(text).join(" "));}
function clearInterruption(text){
 const q=words(text);
 if(q.length>=3)return true;
 return q.length>=2&&/^(?:alfred|wait|actually|no|sorry|what|how|why|can|could|please|hold|stop|but)/.test(q[0]);
}
function playbackEcho(text,spoken){
 const q=words(text);if(!q.length)return false;
 for(const line of spoken||[]){
  const s=words(line);
  if(q.length===1){if(s.includes(q[0]))return true;continue;}
  for(let i=0;i+q.length<=s.length;i++){
   let same=0;for(let j=0;j<q.length;j++)if(q[j]===s[i+j])same++;
   if(same===q.length||q.length>=4&&same/q.length>=.8)return true;
  }
 }
 return false;
}
function likelyEcho(text,spoken){
 const tokens=s=>String(s||"").toLowerCase().match(/[a-z0-9']+/g)||[];
 const heard=tokens(text),tail=tokens(spoken).slice(-5);
 if(heard.length<3||tail.length<3)return false;
 const overlap=heard.filter(word=>tail.includes(word)).length;
 return overlap/heard.length>=0.8&&overlap/tail.length>=0.6;
}
// Pure sustained RMS detector; calibrate against initial playback bleed.
function createBleedGate({calibrationMs=250,sustainedMs=150,minRms=0.08}={}){
 let start=null,peak=0,above=null,fired=false;
 return {sample(rms,at){if(fired||!Number.isFinite(rms))return false;if(start===null)start=at;
  if(at-start<calibrationMs){peak=Math.max(peak,rms);return false;}
  if(rms<Math.max(minRms,peak*2.5)){above=null;return false;}
  if(above===null)above=at;
  if(at-above<sustainedMs)return false;fired=true;return true;
 }};
}
root.AlfredNativeHearing={probe,install,create,likelyEcho,createBleedGate,INTERIM_SOFT_COMMIT_MS,probeApple,playbackEcho,selectMode};
})(typeof window!=="undefined"?window:globalThis);
