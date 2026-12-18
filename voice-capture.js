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

function createUtteranceDetector(sampleRate,{fast=false}={}) {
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
      const loud = level > Math.max(0.010, Math.min(0.045, noiseFloor * 2.7));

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

      // Keep natural mid-sentence pauses, but detect a brief answer sooner.
      const endPause=fast?(voiced>1.3?0.72:voiced<0.28?0.48:0.62):(voiced>1.3?0.85:0.70);
      if (quiet < endPause && elapsed < 20) return null;
      const excessSilence = Math.floor(Math.max(0, quiet - (fast?0.16:0.25)) / seconds);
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

// Resample by averaging input sample ranges, rather than dropping samples.
function encodeUtteranceWav(parts, rate) {
  const count=parts.reduce((n,p)=>n+p.length,0), len=Math.floor(count*16000/rate);
  const all=new Float32Array(count);let at=0;
  for(const p of parts){all.set(p,at);at+=p.length;}
  const b=new ArrayBuffer(44+len*2),v=new DataView(b);
  const str=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  str(0,"RIFF");v.setUint32(4,36+len*2,true);str(8,"WAVE");str(12,"fmt ");
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  str(36,"data");v.setUint32(40,len*2,true);
  for(let i=0;i<len;i++){
    const start=Math.floor(i*rate/16000),end=Math.max(start+1,Math.floor((i+1)*rate/16000));
    let sum=0;for(let j=start;j<Math.min(end,count);j++)sum+=all[j];
    const x=Math.max(-1,Math.min(1,sum/Math.max(1,Math.min(end,count)-start)));
    v.setInt16(44+i*2,x*(x<0?32768:32767),true);
  }
  return b;
}
async function conversationTranscriptionRequest(key,audio,signal){
  const response=await fetch("/api/voice-transcribe",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"audio/wav"},body:audio,signal,cache:"no-store"});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||"Transcription failed.");
  return result;
}

// Explicit mute persists; automatic suspension does not change that preference.
function createHandsfreeLifecycle({canStart,isActive,isPaused,setPaused,start,stop}){
  return {
    resume(){if(canStart()&&!isActive()&&!isPaused())start(false);},
    suspend(){if(isActive())stop();},
    toggle(){
      if(isActive()){setPaused(true);stop();return;}
      setPaused(false);if(canStart(true))start(true);
    }
  };
}
