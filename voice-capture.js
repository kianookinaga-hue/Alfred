const CAPTURE_FRAME_SIZE = 512;

function createAdaptiveTurnController({ cooldownMs = 3500, threshold = 0.62 } = {}) {
  let lastBackchannel = -Infinity;
  const forms = ["nod", "mm", "right", "i_see"];
  let formIdx = 0;
  const sigmoid = value => 1 / (1 + Math.exp(-value));
  const clamp01 = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return {
    decideTurn({ text = "", pauseMs = 0, energyDrop = 0.5, fallingPitch = false } = {}) {
      const transcript = String(text ?? "").trim();
      const question = /[?？]\s*$/.test(transcript);
      const complete = /[.!。！]\s*$/.test(transcript);
      const filler = /\b(?:um+|uh+|er+|ah+|hmm+|well|so|like|you know|i mean|actually|let me see|let's see)\s*$/i.test(transcript);
      const incomplete = /(?:,|;|:|—|-|\b(?:and|but|or|because|the|a|an|to|of|for|with|that|which|who|if|when|while)\s*)/i.test(transcript);
      let logit = -1.2 + (question ? 2.6 : complete ? 1.6 : 0) +
        Math.min(1.8, Math.max(0, pauseMs) / 600) +
        (clamp01(energyDrop) - 0.5) * 1.2 + (fallingPitch ? 0.5 : 0);
      if (filler) logit -= 2.4;
      if (incomplete) logit -= 1.8;
      const probability = Number(sigmoid(logit).toFixed(4));
      const kind = question ? "question" : filler ? "filler-hold" :
        incomplete ? "incomplete-clause" : complete ? "statement" : "open";
      const waitMs = kind === "question" && probability >= 0.72 ? 350
        : kind === "statement" && probability >= 0.6 ? 550
          : kind === "filler-hold" ? 2100
            : kind === "incomplete-clause" ? 1750
              : probability >= 0.6 ? 750 : 1200;
      return { kind, probability, waitMs, readyToRespond: pauseMs >= waitMs };
    },
    backchannel({ now = Date.now(), speechDurationMs = 0, pauseMs = 0, energyDrop = 0, pitchSlope = 0, isSpeaking = true } = {}) {
      if (!isSpeaking || now - lastBackchannel < cooldownMs || speechDurationMs < 1400) {
        return { shouldBackchannel: false, form: null, probability: 0 };
      }
      const fit = pauseMs >= 100 && pauseMs <= 650 ? 1 : pauseMs > 650 ? 0.35 : 0;
      const probability = Number(sigmoid(
        -2 + fit * 1.9 + clamp01(energyDrop) * 1.1 +
        (pitchSlope < -0.1 ? 0.8 : 0) + Math.min(0.9, speechDurationMs / 6000)
      ).toFixed(4));
      if (probability >= threshold) {
        lastBackchannel = now;
        return { shouldBackchannel: true, form: forms[formIdx++ % forms.length], probability };
      }
      return { shouldBackchannel: false, form: null, probability };
    },
    recordTurn(durationMs = 0, interrupted = false) {
      this.turns.push({ durationMs: Math.max(0, durationMs), interrupted: Boolean(interrupted) });
      if (this.turns.length > this.windowSize) this.turns.shift();
      return {
        turns: this.turns.length,
        meanDurationMs: Math.round(this.turns.reduce((sum, turn) => sum + turn.durationMs, 0) / this.turns.length),
        interruptionRate: Number((this.turns.filter(turn => turn.interrupted).length / this.turns.length).toFixed(3))
      };
    },
    turns: [],
    windowSize: 8
  };
}

function createUtteranceDetector(sampleRate, { maxSeconds = 20, preview = null, live = null, responsive = false } = {}) {
  let prefix = [];
  let frames = [];
  let voiced = 0, strong = 0;
  let quiet = 0;
  let elapsed = 0;
  let noiseFloor = responsive ? 0.0018 : 0.003;
  const ambient=[];
  let calibrated=false,activeFrames=0;
  let pauseHistory=0,completedPreview=null;
  let attempted = false, previewEnd = 0, silentSeconds = 0;

  function reset() {
    prefix = [];
    frames = [];
    activeFrames=strong=voiced=quiet=elapsed=0;
    completedPreview=null;attempted = false;previewEnd=0;silentSeconds=0;
  }

  return {
    reset,
    get speaking() { return frames.length > 0; },
    push(frame) {
      const seconds = frame.length / sampleRate;
      let energy=0,peak=0;
      for(const value of frame)if(Number.isFinite(value)){
        energy+=value*value;
        peak=Math.max(peak,Math.abs(value));
      }
      const level=Math.sqrt(energy/frame.length);
      // A steady fan can exceed the initial speech threshold indefinitely.
      // Learn its level even when capture started before the room settled.
      const windowFrames=Math.max(8,Math.ceil(.48/seconds));
      if(level>.003&&peak>level*1.2)ambient.push(level);
      else ambient.length=0;
      if(ambient.length>windowFrames)ambient.shift();
      if(ambient.length===windowFrames){
        const mean=ambient.reduce((a,b)=>a+b,0)/windowFrames;
        if(ambient.every(v=>Math.abs(v-mean)<mean*.13)){
          if(activeFrames&&activeFrames<windowFrames){
            live?.finish(null);
            reset();
          }
          calibrated=true;
          noiseFloor=mean;
        }
      }
      const threshold=calibrated?noiseFloor*(frames.length?1.16:1.45):
        Math.min(.025,noiseFloor*(frames.length?1.5:2.25));
      const loud=level>Math.max(responsive ? .0021 : .0028,threshold);

      if(loud&&level>=Math.max(0.015,noiseFloor*5))strong+=seconds;
      if (!frames.length) {
        if (!loud) noiseFloor = 0.93 * noiseFloor + 0.07 * level;
        prefix.push(frame);
        if (prefix.length > Math.ceil(0.45 / seconds)) prefix.shift();
        if (!loud) return null;
        activeFrames=1;
        frames = prefix;
        live?.begin(frames);
        prefix = [];
        elapsed = frames.length * seconds;
        voiced = seconds;
        return null;
      }

      activeFrames++;
      frames.push(frame);
      live?.push(frame,loud);
      elapsed += seconds;
      if (loud) {
        voiced += seconds;
        quiet = 0;
        previewEnd=0;silentSeconds=0;
      } else {
        quiet += seconds;
        silentSeconds=level<=0.001?silentSeconds+seconds:0;
        if(quiet-seconds<0.25&&level>0.001)previewEnd=0;
      }

      // Predict the exact frame slice the final silence trim would retain.
      // A completed, non-actionable exchange may end on a shorter clean pause.
      // A premature preview ties up the only decoder for a second full pass.
      // After a false start, give the next two pauses a little more time.
      const previewDelay=pauseHistory?0.36:responsive?0.30:(silentSeconds>=0.096?0.16:0.25);
      if(preview&&!attempted&&quiet>=previewDelay&&voiced>=0.16&&elapsed<maxSeconds){
        attempted=true;
        const trim=Math.max(0,Math.floor((quiet-0.25)/seconds));
        previewEnd=frames.length-trim;
        const check=preview(frames.slice(0,previewEnd));
        completedPreview=typeof check==="function"?check:null;
        if(check===false){previewEnd=0;attempted=false;}
      }
      // Only use a draft belonging to this exact, uninterrupted utterance.
      const cue=!live&&previewEnd&&completedPreview?.();
      const simple=!pauseHistory&&silentSeconds>=0.15&&
        ((cue===true&&quiet>=0.38)||(cue==="question"&&quiet>=0.48));
      if (!simple && quiet < (live?.hold||cue==="hold" ? 1.22 : live?.complete ? 0.55 : voiced > 1.3 ? (responsive?0.68:0.80) : (responsive?0.50:0.65)) && elapsed < maxSeconds) return null;
      const excessSilence = Math.floor(Math.max(0, quiet - 0.25) / seconds);
      const utterance = voiced >= 0.16 || strong>=0.096 ? frames.slice(0, previewEnd || Math.max(1, frames.length - excessSilence)) : null;
      if(utterance&&voiced<0.16)utterance.brief=true;
      if(attempted)pauseHistory=previewEnd?Math.max(0,pauseHistory-1):2;
      live?.finish(utterance);
      reset();
      return utterance;
    },
  };
}

// Transcript-level barge-in guard; not biometric speaker verification.
function classifyAlfredTurn(input,{protectedPlayback=false,recentPlayback=false,holding=false,spoken=[],ownerVerified=false,directedCue=false}={}){
 const text=String(input||"").trim();
 const normalize=s=>String(s||"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
 const q=normalize(text);
 if(!q)return {action:"ignore"};
 if((protectedPlayback||recentPlayback)&&spoken.some(s=>{const n=normalize(s);return n&&(n===q||(q.split(" ").length>=3&&(" "+n+" ").includes(" "+q+" ")));}))return {action:"ignore"};
 if(/^(?:(?:hey )?alfred )?(?:hold on|wait|stop|stop talking|be quiet|stay quiet|give me a moment|give me a minute|not now)(?: alfred)?$/.test(q))return {action:"pause"};
 if(holding&&/^(?:(?:hey )?alfred )?(?:(?:okay|ok|please) )?(?:continue|you can talk now|you can speak now|i m back|i am back)(?: alfred)?$/.test(q))return {action:"resume"};
 if(!protectedPlayback&&!holding)return {action:"submit",text};
 if(spoken.some(s=>{const n=normalize(s);return n&&(n===q||(q.split(" ").length>=3&&(" "+n+" ").includes(" "+q+" ")));}))return {action:"ignore"};
 if((ownerVerified||directedCue)&&!/^(?:yes|yeah|okay|ok|mhm|uh huh|thanks|thank you|right|sure|please|alfred)$/.test(q))return {action:"submit",text};
 // Require a clear interruption cue when the speaker is not verified.
 const addressed=/^(?:hey\s+)?alfred\b[\s,.:!?-]*(.+)$/iu.exec(text);
 const correction=/^(?:hold\s+on|wait|stop|actually)\b[\s,.:!?-]+(.+)$/iu.exec(text);
 const candidate=(addressed?.[1]||correction?.[1]||"").trim();
 if(!normalize(candidate)||/^(?:yes|yeah|okay|ok|mhm|uh huh|thanks|thank you|right|sure|please|alfred)$/.test(normalize(candidate)))return {action:"ignore"};
 return {action:"submit",text:addressed?text:candidate};
}

// Optional addressed-speech gate, not owner authentication or acoustic isolation.
function classifyAlfredFocus(input,{focused=false,spoken=[]}={}){
 const text=String(input??"").trim();
 const norm=s=>String(s??"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
 const q=norm(text);
 if(!q)return {action:"ignore"};
 const addressed=/^(?:hey\s+)?alfred\b(?:[\s,.:!?-]+|$)/iu.exec(text);
 const command=addressed?norm(text.slice(addressed[0].length)):"";
 // Screen mode-switch echoes even when no playback flag is set.
 const echo=spoken.some(s=>{const n=norm(s);return n&&(n===q||(q.split(" ").length>=3&&(" "+n+" ").includes(" "+q+" ")));});
 if(addressed&&/^(?:focus mode|(?:enable|enter|start|turn on) focus mode|only listen when i say your name)$/.test(command))return echo?{action:"ignore"}:{action:"focus-on"};
 if(addressed&&/^(?:normal conversation|(?:disable|exit|stop|turn off) focus mode|resume normal conversation)$/.test(command))return echo?{action:"ignore"}:{action:"focus-off"};
 if(focused&&(!addressed||!command||echo))return {action:"ignore"};
 return {action:"pass"};
}

async function ownerSpeakerRequest(action,key,audio,signal){
 const response=await fetch("/api/speaker/"+action,{method:"POST",headers:{Authorization:"Bearer "+key,...(audio?{"Content-Type":"audio/wav"}:{})},body:audio,signal,cache:"no-store"});
 const data=await response.json().catch(()=>({}));
 if(response.status===401){
  try{localStorage.removeItem("alfred-key")}catch{}
  const e=Error("Owner session expired. Sign in again.");e.name="OwnerSessionExpired";throw e;
 }
 if(!response.ok)throw Error(data.error||"Speaker recognition unavailable");
 return data;
}


// Bounded in-memory queue; each utterance is independently verified before use.
function createVerifiedUtteranceQueue({verify,onResult,onError=()=>{},onOverflow=()=>{},isActive=()=>true,maxPending=3}) {
  const pending=[];
  let running=false;
  async function drain(){
    if(running)return;
    running=true;
    try {
      while(pending.length&&isActive()){
        const utterance=pending.shift();
        try {
          const result=await verify(utterance);
          if(isActive())onResult(result);
        } catch(error) {
          if(isActive())onError(error);
        }
      }
    } finally {
      running=false;
      if(!isActive())pending.length=0;
    }
  }
  return {
    push(utterance){
      if(!isActive())return false;
      if(pending.length>=maxPending){onOverflow();return false;}
      pending.push(utterance);
      void drain();
      return true;
    },
    clear(){pending.length=0;}
  };
}

// Hands-free is a durable owner preference, not an unrestricted background
// recorder. The host can stop capture whenever visibility, network or access
// changes; asynchronous starts are invalidated before a new session begins.
function createHandsFreeSession({
 enabled=true,savePreference=()=>{},visible,online,hasCredential,start,stop,
 onState=()=>{},onError=()=>{},now=Date.now
}){
 let wanted=enabled!==false,phase=wanted?"standby":"off",generation=0,locked=false;
 let lastInterruption=-Infinity,starting=null,waitingForGesture=false,blocked=false;
 const state=()=>({enabled:wanted,phase,waitingForGesture});
 const publish=()=>onState(state());
 function halt(next,preserveGate=false){
  generation++;starting=null;if(!preserveGate)waitingForGesture=false;
  stop();phase=next;publish();
 }
 function attempt(gesture=false){
  if(!wanted||locked||!visible()||!online()||phase==="active"||phase==="starting")return Promise.resolve(false);
  if(blocked&&!gesture){phase="blocked";publish();return Promise.resolve(false);}
  if(!gesture&&(!hasCredential()||waitingForGesture)){
   phase="activation";waitingForGesture=true;publish();return Promise.resolve(false);
  }
  const id=++generation;phase="starting";waitingForGesture=false;blocked=false;publish();
  // Invoke synchronously from the owner's gesture when required by WebKit.
  let result;
  try{result=start({gesture});}catch(e){result=Promise.reject(e);}
  starting=Promise.resolve(result).then(ok=>{
   if(id!==generation||!wanted||locked||!visible()||!online())return false;
   if(ok===false){blocked=true;halt("blocked");return false;}
   phase="active";publish();return true;
  }).catch(error=>{
   if(id!==generation)return false;
   const needsActivation=error?.name==="AudioActivationRequired"&&!gesture;
   blocked=!needsActivation;halt(needsActivation?"activation":"blocked");
   waitingForGesture=needsActivation;publish();onError(error,needsActivation);
   return false;
  }).finally(()=>{if(id===generation)starting=null;});
  return starting;
 }
 function refresh(){
  if(locked||!wanted)return Promise.resolve(false);
  if(!visible()||!online()){
   if(phase!=="standby")halt("standby",true);
   return Promise.resolve(false);
  }
  return attempt(false);
 }
 publish();
 return {
  state,
  refresh,
  activate(){return wanted&&phase==="activation"?attempt(true):Promise.resolve(false);},
  toggle(){
   if(locked)return Promise.resolve(false);
   if(wanted&&(phase==="active"||phase==="starting"||phase==="standby")){
    wanted=false;savePreference(false);halt("off");return Promise.resolve(false);
   }
   wanted=true;blocked=false;savePreference(true);return attempt(true);
  },
  suspend(){if(wanted&&!locked&&phase!=="off"&&phase!=="standby")halt("standby",true);},
  fault(){blocked=true;halt(wanted?"blocked":"off");},
  interruption(){
   if(!wanted||locked)return Promise.resolve(false);
   if(now()-lastInterruption<30000){blocked=true;halt("blocked");return Promise.resolve(false);}
   lastInterruption=now();blocked=false;halt("standby");return refresh();
  },
  lock(){locked=true;halt("off");}
 };
}

// Directed-speech attention is intentionally independent of speaker identity.
// A recent exchange makes ordinary follow-ups natural, while explicit asides,
// another addressee and isolated ambient fragments do not trigger a reply.
function classifyAlfredAddress(input,{engaged=false,awaitingAnswer=false,aside=false,ownerVerified=false,holding=false,protectedPlayback=false}={}){
 const text=String(input??"").trim(),q=text.toLowerCase().replace(/[^\p{L}\p{N}'’]+/gu," ").trim();
 const result=(action,cue=null)=>({action,cue});
 if(!q)return result("ignore");
 const named=/^(?:hey\s+)?alfred\b(?:[\s,.:!?-]+|$)/i.test(text)||/[,;:]\s*alfred[.!? ]*$/i.test(text)||/^(?:hold on|wait|stop|be quiet|continue|please continue|you can speak now|you can talk now)\s+alfred[.!? ]*$/i.test(text);
 const other=/^(?:(?:hey|yo|hi|hello)\s+)?(?:mom|mum|dad|bro|sis|guys|everyone|team|sir|ma'am|siri|alexa|google|chatgpt)\b(?:[\s,.:!?-]+|$)/i.test(text)&&!named
   ||/^(?:hey|yo|hi|hello)\s+(?!(?:alfred|there|how|what|can|could|would|do|did|are|is|will|good|i|you)\b)[A-Z][\p{L}'’-]{1,24}(?:\s*[,!:]|\s+(?=can|could|would|will|did|do|are|please|listen|what|where)\b)/u.test(text)
   ||/^(?!(?:alfred|okay|ok|alright|right|actually|please|well|so|hey|hi|hello|wait|look|listen|sure|yes|no|now|then)\b)[\p{L}][\p{L}'’-]{1,24},\s+(?:can|could|would|will|did|do|are|please|listen|hey|what|where)\b/iu.test(text);
 // A deliberate aside suppresses proactive talk, without stopping the session.
 if(/\b(?:i(?:'m| am) not talking to you|i(?:'m| am) talking to (?:someone|somebody|him|her|them|my (?:mom|mum|dad|friend))|not you alfred|i(?:'m| am) on (?:the|a) (?:phone|call)|don't answer (?:that|this)|i wasn't talking to you)\b/i.test(text))return result("aside");
 if(other)return result("ignore","elsewhere");
 const returned=/^(?:(?:okay|ok|right|alright)[ ,]+)?(?:i(?:'m| am) back|you can (?:talk|speak) now|resume our conversation|back to (?:you|our conversation))[.!? ]*$/i.test(text);
 if(returned)return result("resume");
 if(named)return result("direct","name");
 const quiet=/^(?:hold on|wait|stop|stop talking|be quiet|stay quiet|give me a moment|give me a minute|not now)[.!? ]*$/i.test(text);
 if(quiet)return result(protectedPlayback||engaged||holding?"direct":"ignore");
 if(holding||aside)return result("ignore");
 // Obvious assistant-facing requests and questions can reopen a conversation
 // even after a long period of silence. No repeated wake phrase is required.
 const directed=/^(?:(?:hey|okay|ok|right|alright|please)[ ,]+)*(?:tell me|show me|i (?:need|want|would like) (?:your help|your opinion|to ask you|to talk to you)|read (?:me|my|the)|check (?:my|the|your)|look up|find (?:me|my|the)|search (?:for|the)|remember|remind me|make a note|take a note|add (?:a|an|this|to)|set (?:a|an|my|the)|open (?:my|the|batcomputer)|can you|could you|would you|will you|do you|did you|have you|are you|what['’]s|how['’]s|where['’]s|who['’]s|when['’]s|why['’]s|what (?:time|day|date|is|are|was|were|do|did|does|can|could|should|would|happened|about)|which (?:one|is|are|would|should|do)|how (?:are|is|do|did|does|can|should|would|much|many|long)|when (?:is|are|was|will|did|do)|where (?:is|are|was|can|should|did)|why (?:is|are|do|did|does|would|should)|who (?:is|are|was)|good (?:morning|afternoon|evening)|hello|hey there|hi)[\s,.:!?-]*\b/i.test(text);
 if(directed)return result("direct","request");
 // A meaningful conversational continuation can be a statement, not a command.
 // Short acknowledgements only count when there is a genuine current question.
 const fragment=/^(?:yes|yeah|yep|no|nah|okay|ok|mhm|mm hmm|uh huh|right|sure|thank you|thanks|please|huh|what|sorry|\d+)$/.test(q);
 if(fragment)return result(engaged&&awaitingAnswer?"direct":"ignore");
 if(engaged&&(q.split(" ").length>=2||ownerVerified))return result("direct","continuation");
 return result("ignore");
}
function createConversationAttention({clock=Date.now,windowMs=90000}={}){
 let until=0,awaitingAnswer=false,aside=false,elsewhereUntil=0;
 return {
  get aside(){return aside||clock()<elsewhereUntil;},
  reset(){until=0;awaitingAnswer=false;aside=false;elsewhereUntil=0;},
  opened(){until=clock()+windowMs;awaitingAnswer=false;aside=false;elsewhereUntil=0;},
  spoke(text){until=clock()+windowMs;awaitingAnswer=/\?\s*$/.test(String(text||""));},
  inspect(text,options={}){return classifyAlfredAddress(text,{...options,aside,engaged:clock()<until&&clock()>=elsewhereUntil,awaitingAnswer});},
  accept(result){
   if(result.action==="aside"){aside=true;until=0;awaitingAnswer=false;}
   if(result.cue==="elsewhere"){elsewhereUntil=clock()+15000;until=0;awaitingAnswer=false;}
   if(result.action==="direct"||result.action==="resume"){aside=false;elsewhereUntil=0;until=clock()+windowMs;awaitingAnswer=false;}
  },
  hear(text,options={}){const result=this.inspect(text,options);this.accept(result);return result;}
 };
}

// A tentative local transcript has no route to actions or UI. Only consume it
// after finalization, and only if the exact same frame objects were retained.
function createTurnPreview(decode,signal,isSimple=null){
 let pending=null;
 signal.addEventListener("abort",()=>{pending=null},{once:true});
 return {
  start(frames){
   if(pending||signal.aborted)return;
   const result=Promise.resolve().then(()=>{signal.throwIfAborted();return decode(frames)})
    .then(text=>({text}),error=>error?.uncertain?{error}:null);
   const job=pending={frames,result};
   if(!isSimple)return;
   let complete=false;
   result.then(value=>{
    if(pending===job&&value?.error?.incomplete)complete="hold";
    if(pending===job&&typeof value?.text==="string"&&!signal.aborted){
     const line=value.text.trim();
     if(/\b(?:and|because|the|to|with|my|your|uh|um|could you|can you)[.?!, ]*$/i.test(line))complete="hold";
     else if(/^(?:what|where|when|who|why|how|is|are|did|does|do)\b(?:\s+\S+){3,}\?$/i.test(line)&&
             !/\b(?:call|delete|cancel|send|set|remind|open|pay|buy|unlock|deploy|save|change|transfer|schedule)\b/i.test(line))complete="question";
     try{if(isSimple(line)===true)complete=true;}catch{}
    }
   });
   return ()=>pending===job&&!signal.aborted?complete:false;
  },
  async finish(frames){
   const job=pending;
   if(job){
    const result=await job.result;
    pending=null;
    signal.throwIfAborted();
    if(result&&job.frames.length===frames.length&&frames.every((v,i)=>v===job.frames[i])){
     if(result.error)throw result.error;
     return result.text;
    }
   }
   signal.throwIfAborted();
   return decode(frames);
  }
 };
}

// Match delayed fragments across streamed sentences, never store them on disk.
function rejectCapturedSpeech(utterance,echo){
 return text=>echo(text)||(utterance.brief===true&&
   !/^(?:(?:(?:hey )?alfred[ ,]+)?(?:stop|wait|hi|hello|hey|thanks|hold on)|(?:hey|hello|hi)[ ,]+alfred|alfred)[.!?]*$/i.test(String(text).trim()));
}
function createPlaybackGuard(history=[]){
 const words=s=>String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/ +/);
 return {
  clear(){history=[]},
  remember(text,now){
   const tokens=words(text).slice(-500);
   if(history.at(-1)?.tokens.join(' ')===tokens.join(' '))history.at(-1).now=now;
   else history.push({tokens,now});
   history=history.slice(-4);
  },
  snapshot(now){
   const guard=createPlaybackGuard(history.map(h=>({...h})));
   return text=>guard.matches(text,now);
  },
  matches(text,now){
   history=history.filter(h=>now-h.now<=6000);
   const q=words(text);
   if(q.length<3||q.length>100)return false;
   const spoken=history.flatMap(h=>h.tokens);
   // Allow a single omitted word in a long echo, except for control words.
   const protectedWord=w=>/^(alfred|stop|wait|pause|cancel|no|not|never|don|remind|send|delete|call|set|change|move|one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/.test(w);
   if(q.length>=6&&!q.some(protectedWord)){
    for(let i=0;i+q.length<spoken.length;i++){
     let j=0;
     while(j<q.length&&q[j]===spoken[i+j])j++;
     if(j===0||j===q.length||protectedWord(spoken[i+j]))continue;
     while(j<q.length&&q[j]===spoken[i+j+1])j++;
     if(j===q.length)return true;
    }
   }
   for(let i=0;i+q.length<=spoken.length;i++){
    let misses=0;
    for(let j=0;j<q.length;j++)if(q[j]!==spoken[i+j]&&++misses>1)break;
    if(!misses)return true;
    // Never suppress a changed instruction, number or wake word by fuzzy match.
    if(misses===1&&q.length>=7&&!q.some(protectedWord)&&!spoken.slice(i,i+q.length).some(protectedWord))return true;
   }
   return false;
  }
 };
}

// Private loopback only. A failed stream reuses the original, complete PCM locally.
function createLabHearing(config,rate,signal,partial){
 if(!config||location.origin!=="http://127.0.0.1:8787"||
    !/^ws:\/\/127\.0\.0\.1:\d{1,5}\/audio$/.test(config.url)||
    !/^[A-Za-z0-9+/]{43}=$/.test(config.token)||rate<16000)return null;
 const results=new WeakMap();
 let current;
 function begin(prefix){
  current?.cancel();
  if(signal.aborted||document.hidden)return;
  let ws;
  try{ws=new WebSocket(config.url)}catch{return}
  let ready=false,done=false,finishing=false,timer,resolve;
  const result=new Promise(r=>{resolve=r});
  const backlog=[];
  function flush(value=null){
   if(done)return;
   done=true;if(current===job)current=null;clearTimeout(timer);backlog.length=0;
   signal.removeEventListener("abort",cancel);
   document.removeEventListener("visibilitychange",hide);
   ws.close();resolve(value);
  }
  function cancel(){flush()}
  function hide(){if(document.hidden)cancel()}
  function send(data){
   if(done)return;
   if(!ready){
    if(backlog.length>=32)return cancel();
    backlog.push(data);return;
   }
   if(ws.readyState!==1||ws.bufferedAmount>32768)return cancel();
   try{ws.send(data)}catch{cancel()}
  }
  // Carry fractional resampling phase between microphone callbacks.
  let phase=0,sum=0,count=0,pcm=new Int16Array(512),used=0;
  function push(frame){
   if(done)return;
   for(const x of frame){
    sum+=Number.isFinite(x)?x:0;count++;phase+=16000;
    if(phase<rate)continue;
    phase-=rate;
    pcm[used++]=Math.round(Math.max(-1,Math.min(1,sum/count))*32767);
    sum=count=0;
    if(used===512){send(pcm);pcm=new Int16Array(512);used=0}
   }
  }
  const job=current={cancel,push,hold:false,finish(frames){
   if(done||!frames)return cancel();
   results.set(frames,result);finishing=true;current=null;
   if(used)send(pcm);
   send("finish");
   clearTimeout(timer);timer=setTimeout(cancel,850);
  }};
  signal.addEventListener("abort",cancel,{once:true});
  document.addEventListener("visibilitychange",hide);
  timer=setTimeout(cancel,1200);
  ws.onopen=()=>{if(!done)ws.send(Uint8Array.from(atob(config.token),c=>c.charCodeAt(0)))};
  ws.onerror=ws.onclose=cancel;
  ws.onmessage=({data})=>{
   if(done||signal.aborted||document.hidden||typeof data!=="string")return cancel();
   if(data==="ready"&&!ready){
    ready=true;if(!finishing)clearTimeout(timer);
    for(const item of backlog.splice(0))send(item);
   }else if(ready&&data.startsWith("partial ")){
    if(!finishing)partial(data.slice(8));
   }else if(ready&&(data==="hold"||data==="end")){job.hold=data==="hold";job.complete=data==="end"}
   else if(ready&&finishing&&data.startsWith("final "))flush(data.slice(6).trim());
   else cancel();
  };
  for(const frame of prefix)push(frame);
 }
 return {begin,push:(frame,loud)=>{if(current&&loud){current.complete=false;current.hold=false}current?.push(frame)},finish:frames=>current?.finish(frames),
  get hold(){return current?.hold===true},
  get complete(){return current?.complete===true},
  async recognize(frames,fallback){
   const text=await results.get(frames);
   signal.throwIfAborted();
   return text??fallback(frames);
  }};
}

// Some browsers accept the initial constraint but leave AEC disabled.
async function restoreEchoCancellation(track){
 if(!track?.applyConstraints||track.getSettings?.().echoCancellation!==false)return;
 try{
  await track.applyConstraints({...track.getConstraints?.(),echoCancellation:{exact:true}});
 }catch{} // Retain the microphone and transcript guard on unsupported hardware.
}
