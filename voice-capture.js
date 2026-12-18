const CAPTURE_FRAME_SIZE = 1024;
const SPEECH_SAMPLE_RATE = 16000;

// Flux ingests 80 ms of mono, signed little-endian PCM per message.
function createMicEncoder(sampleRate, send) {
  const bytesPerChunk = SPEECH_SAMPLE_RATE * 0.08 * 2;
  let buffer = new DataView(new ArrayBuffer(bytesPerChunk));
  let offset = 0;
  let phase = 0;
  let sum = 0;
  let samples = 0;

  return (frame, size = frame.length) => {
    for (let index = 0; index < size; index++) {
      const sample = frame ? frame[index] : 0;
      sum += sample;
      samples++;
      phase += SPEECH_SAMPLE_RATE;
      while (phase >= sampleRate) {
        const value = samples ? sum / samples : sample;
        const pcm = Math.max(-1, Math.min(1, value));
        buffer.setInt16(offset, pcm * (pcm < 0 ? 32768 : 32767), true);
        offset += 2;
        phase -= sampleRate;
        sum = samples = 0;

        if (offset === bytesPerChunk) {
          send(buffer.buffer);
          buffer = new DataView(new ArrayBuffer(bytesPerChunk));
          offset = 0;
        }
      }
    }
  };
}

function createUtteranceDetector(sampleRate) {
  let prefix = [];
  let frames = [];
  let voiced = 0;
  let quiet = 0;
  let elapsed = 0;
  let noiseFloor = 0.006;

  function reset() {
    prefix = [];
    frames = [];
    voiced = quiet = elapsed = 0;
  }

  return {
    reset,
    get speaking() { return frames.length > 0; },
    push(frame) {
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

      if (quiet < (voiced > 1.3 ? 0.85 : 0.70) && elapsed < 20) return null;
      const excessSilence = Math.floor(Math.max(0, quiet - 0.25) / seconds);
      const utterance = voiced >= 0.16 ? frames.slice(0, frames.length - excessSilence) : null;
      reset();
      return utterance;
    },
  };
}

// Transcript-level barge-in guard; not biometric speaker verification.
function classifyAlfredTurn(input,{protectedPlayback=false,recentPlayback=false,holding=false,spoken=[],ownerVerified=false}={}){
 const text=String(input||"").trim();
 const normalize=s=>String(s||"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
 const q=normalize(text);
 if(!q)return {action:"ignore"};
 if((protectedPlayback||recentPlayback)&&spoken.some(s=>{const n=normalize(s);return n&&(n===q||(q.split(" ").length>=3&&(" "+n+" ").includes(" "+q+" ")));}))return {action:"ignore"};
 if(/^(?:(?:hey )?alfred )?(?:hold on|wait|stop)(?: alfred)?$/.test(q))return {action:"pause"};
 if(holding&&/^(?:(?:hey )?alfred )?(?:(?:okay|ok|please) )?continue(?: alfred)?$/.test(q))return {action:"resume"};
 if(!protectedPlayback&&!holding)return {action:"submit",text};
 if(spoken.some(s=>{const n=normalize(s);return n&&(n===q||(q.split(" ").length>=3&&(" "+n+" ").includes(" "+q+" ")));}))return {action:"ignore"};
 if(ownerVerified&&!/^(?:yes|yeah|okay|ok|mhm|uh huh|thanks|thank you|right|sure|please|alfred)$/.test(q))return {action:"submit",text};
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
          if(isActive())onResult(result,utterance);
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

// Volatile, device-local measurements. No transcript, audio, identity or
// telemetry request is stored. A scheduled PCM buffer is not proof that the
// phone speaker actually played it (e.g. Bluetooth routing or mute).
function createAlfredVoiceMetrics(now=()=>performance.now(),limit=30){
  const samples=[];
  let active=null;
  const round=n=>Math.round(n);
  const percentile=(values,p)=>{
    if(!values.length)return null;
    const sorted=[...values].sort((a,b)=>a-b);
    return sorted[Math.ceil(sorted.length*p)-1];
  };
  function snapshot(){
    const reply=samples.map(s=>s.reply);
    const verification=samples.map(s=>s.verification).filter(Number.isFinite);
    return {samples:reply.length,firstScheduledAudioMs:{median:percentile(reply,.5),p95:percentile(reply,.95)},
      detectedEndToTranscriptMs:{samples:verification.length,median:percentile(verification,.5)}};
  }
  return {
    start(endedAt){
      const started=now();
      active={started,verification:Number.isFinite(endedAt)&&endedAt<=started?round(started-endedAt):null,recorded:false};
      return active;
    },
    current:()=>active,
    firstAudio(turn){
      if(!turn||turn!==active||turn.recorded)return;
      turn.recorded=true;
      samples.push({reply:round(Math.max(0,now()-turn.started)),verification:turn.verification});
      if(samples.length>limit)samples.shift();
    },
    finish(turn){if(turn===active)active=null;},
    snapshot,
    describe(){
      const data=snapshot();
      if(!data.samples)return "I haven't measured a completed voice response in this session yet. Ask me a few questions first.";
      const seconds=(data.firstScheduledAudioMs.median/1000).toFixed(1);
      const verification=data.detectedEndToTranscriptMs.median;
      return "Across my last "+data.samples+" measured "+(data.samples===1?"reply":"replies")+", I typically schedule my first audio "+seconds+" seconds after accepting your transcript."+
        (verification===null?"":" Owner verification and transcription took about "+(verification/1000).toFixed(1)+" seconds after detecting the end of speech.")+
        " These are local timings, not an audible playback test.";
    }
  };
}
