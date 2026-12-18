// Independent foreground listening experiment. All audio and corrections stay
// in the browser. These estimates are acoustic activity, NOT speaker identity.
import {to16k} from "./whisper-local.js";

export function createAdaptiveListener(sampleRate) {
  if(!Number.isFinite(sampleRate)||sampleRate<16000||sampleRate>192000)throw Error("Unsupported sample rate");
  let prefix=[],frames=[],calibration=[],calibrated=false,noise=.006,elapsed=0,voiced=0,quiet=0,candidate=0;
  let peak=0,voiceEnergy=0;
  const limit=17;
  function resetTurn(){prefix=[];frames=[];elapsed=voiced=quiet=candidate=peak=voiceEnergy=0;}
  function calibrate(){resetTurn();calibrated=false;calibration=[];noise=.006;}
  function output(frame,level,clip=null){
    return {state:!calibrated?"calibrating":frames.length?"speech":"listening",
      level,noiseFloor:noise,clip};
  }
  return {
    calibrate,
    get speaking(){return frames.length>0;},
    push(frame) {
      if(!(frame instanceof Float32Array)||!frame.length||frame.length>8192)throw Error("Invalid microphone frame");
      const dt=frame.length/sampleRate;
      let total=0;
      for(const x of frame){const v=Number.isFinite(x)?Math.max(-1,Math.min(1,x)):0;total+=v*v;}
      const level=Math.sqrt(total/frame.length);
      if(!calibrated){
        calibration.push({level,dt});
        if(calibration.reduce((sum,x)=>sum+x.dt,0)<.42)return output(frame,level);
        const levels=calibration.map(x=>x.level).sort((a,b)=>a-b);
        noise=Math.max(.002,Math.min(.035,levels[Math.floor(levels.length*.5)]||.002));calibrated=true;calibration=[];
        return output(frame,level);
      }
      const high=Math.max(.009,Math.min(.09,noise*2.8));
      const low=Math.max(.006,Math.min(.06,noise*1.8));
      if(!frames.length){
        prefix.push(frame);
        while(prefix.length>1&&prefix.reduce((s,x)=>s+x.length/sampleRate,0)>.40)prefix.shift();
        if(level>=high)candidate+=dt;
        else {candidate=0;noise=Math.max(.002,Math.min(.05,noise*.97+level*.03));}
        if(candidate<.09)return output(frame,level);
        frames=prefix;prefix=[];elapsed=frames.reduce((s,x)=>s+x.length/sampleRate,0);
        voiced=candidate;peak=level;voiceEnergy=level*level*voiced;quiet=0;
        return output(frame,level);
      }
      frames.push(frame);elapsed+=dt;
      if(level>=low){voiced+=dt;quiet=0;peak=Math.max(peak,level);voiceEnergy+=level*level*dt;}
      else quiet+=dt;
      // A short acknowledgment can finish sooner; retain natural interior pauses.
      const pause=voiced<.35?.51:voiced<1.4?.69: .86;
      if(quiet<pause&&elapsed<limit)return output(frame,level);
      const forced=elapsed>=limit&&quiet<pause;
      if(voiced<.18){resetTurn();return output(frame,level);}
      const trim=Math.floor(Math.max(0,quiet-.16)/dt);
      const retained=frames.slice(0,Math.max(1,frames.length-trim));
      const raw=new Float32Array(retained.reduce((n,x)=>n+x.length,0));let at=0;
      for(const part of retained){raw.set(part,at);at+=part.length;}
      const clip={audio:to16k(raw,sampleRate),endpointMs:Math.round(quiet*1000),durationMs:Math.round(raw.length/sampleRate*1000),forced,peak,speechRms:Math.sqrt(voiceEnergy/voiced)};
      resetTurn();
      return output(frame,level,clip);
    }
  };
}

// Serializes local inference; pausing discards pending clips and ignores late
// results from the previous listening session. Never retains more than 2 clips.
export function createLocalQueue({send,onResult,onError,onOverflow=()=>{},onBusy=()=>{},now=()=>performance.now(),maxPending=2}) {
  let epoch=0,nextId=0,pending=[],active=null;
  function pump(){
    if(active||!pending.length){onBusy(Boolean(active),pending.length);return;}
    const job=pending.shift();active=job;job.started=now();onBusy(true,pending.length);
    try{send({type:"transcribe",id:job.id,audio:job.clip.audio},[job.clip.audio.buffer]);}
    catch(e){const old=active;active=null;if(old.epoch===epoch)onError(String(e.message||e));pump();}
  }
  return {
    push(clip,expected=""){
      if(pending.length>=maxPending){onOverflow();return false;}
      pending.push({id:++nextId,epoch,clip,expected,queued:now()});pump();return true;
    },
    receive(data){
      if(!active||data.id!==active.id)return false;
      const job=active;active=null;
      if(job.epoch===epoch){
        if(data.type==="result")onResult({text:String(data.text||""),inferenceMs:data.elapsed,endpointMs:job.clip.endpointMs,durationMs:job.clip.durationMs,
          queuedMs:Math.max(0,job.started-job.queued),turnMs:job.clip.endpointMs+Math.max(0,now()-job.queued),forced:job.clip.forced,expected:job.expected});
        else onError(String(data.message||"Local transcription failed."));
      }
      pump();return true;
    },
    cancel(){epoch++;pending=[];onBusy(Boolean(active),0);},
    get busy(){return Boolean(active);}
  };
}

const normalize=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
export function cleanCorrections(input){
  if(!Array.isArray(input))return [];
  return input.filter(x=>typeof x?.heard==="string"&&typeof x?.intended==="string"&&normalize(x.heard)&&normalize(x.intended)&&x.heard.length<=120&&x.intended.length<=120&&normalize(x.heard)!==normalize(x.intended)).slice(-30);
}
export function rememberCorrection(entries,heard,intended){
  const pair={heard:String(heard||"").trim(),intended:String(intended||"").trim()};
  const valid=cleanCorrections([pair]);
  if(!valid.length)throw Error("Enter different original and intended words (120 characters maximum).");
  return cleanCorrections([...cleanCorrections(entries).filter(x=>normalize(x.heard)!==normalize(pair.heard)),pair]);
}
// Suggestions only. Whole-utterance matches avoid silently replacing unrelated
// words or turning an uncertain utterance into an instruction.
export function correctionSuggestion(entries,raw){
  return cleanCorrections(entries).find(x=>normalize(x.heard)===normalize(raw))?.intended||"";
}
