const CAPTURE_FRAME_SIZE = 1024;

function createUtteranceDetector(sampleRate) {
  let prefix = [];
  let frames = [];
  let voiced = 0;
  let quiet = 0;
  let elapsed = 0;
  let noiseFloor = 0.006;
  let barge = false;

  function reset() {
    prefix = [];
    frames = [];
    voiced = quiet = elapsed = 0;
    barge = false;
  }

  return {
    reset,
    get speaking() { return frames.length > 0; },
    get voicedSeconds() { return voiced; },
    push(frame,{interrupting=false}={}) {
      const seconds = frame.length / sampleRate;
      let energy = 0;
      for (const value of frame) energy += value * value;
      const level = Math.sqrt(energy / frame.length);
      const loud = level > Math.max(0.014, Math.min(0.045, noiseFloor * 2.7));

      if (!frames.length) {
        if (!loud) noiseFloor = 0.93 * noiseFloor + 0.07 * level;
        prefix.push(frame);
        if (prefix.length > Math.ceil(0.45 / seconds)) prefix.shift();
        if (!loud) return null;
        barge = interrupting === true;
        frames = prefix;
        prefix = [];
        elapsed = frames.length * seconds;
        voiced = seconds;
        return null;
      }

      frames.push(frame);
      elapsed += seconds;
      if (loud) {
        voiced += seconds;
        quiet = 0;
      } else {
        quiet += seconds;
      }

      // Short replies and interruptions need less trailing silence; give
      // longer utterances extra room for pauses. Keep level, voiced minimum,
      // pre-roll and trailing audio preservation unchanged.
      const endpoint = barge ? (voiced > 1.3 ? 0.55 : 0.34) : (voiced > 1.3 ? 0.65 : 0.44);
      if (quiet < endpoint && elapsed < 20) return null;
      const excessSilence = Math.floor(Math.max(0, quiet - 0.25) / seconds);
      const utterance = voiced >= 0.16 ? frames.slice(0, frames.length - excessSilence) : null;
      reset();
      return utterance;
    },
  };
}

// Acoustic activity is not proof of a command or an owner match. Briefly
// duck only the current player; verified/directed transcript routing remains
// the sole authority to stop a reply. A stale recognition result cannot
// restore or change a different player's volume.
function createBargeDucking({getPlayer,setTimer=setTimeout,clearTimer=clearTimeout,maxMs=3000}){
 let current=null;
 function finish(token){
  if(!current||current.token!==token)return false;
  const {player,timer}=current;current=null;clearTimer(timer);
  player.setDucked(false);return true;
 }
 return {
  begin(){
   const player=getPlayer();
   if(!player||player.cancelled||typeof player.setDucked!=="function")return null;
   if(current){if(current.player===player){clearTimer(current.timer);current=null;}else finish(current.token);}
   const token={};player.setDucked(true);
   current={player,token,timer:setTimer(()=>finish(token),maxMs)};return token;
  },
  finish,
  reset(){if(current)finish(current.token);}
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
 const data=await response.json();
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
  opened(){until=clock()+Math.min(windowMs,25000);awaitingAnswer=false;aside=false;elsewhereUntil=0;},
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
