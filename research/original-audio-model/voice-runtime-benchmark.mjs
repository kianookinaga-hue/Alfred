// Research-only voice loop benchmark. Inject the actual local recognizer and
// original PocketEngine for a real run. No audio or transcript is persisted.
import {to16k,wordError} from "../../whisper-local.js";

const RATE=16000, OUTPUT_RATE=24000;
function assertAudio(audio,rate,label){
 if(!(audio instanceof Float32Array)||audio.length<rate/10||audio.some(x=>!Number.isFinite(x)||Math.abs(x)>1.01))
  throw Error("Invalid "+label+" PCM");
}
function join(chunks){
 const n=chunks.reduce((sum,chunk)=>sum+chunk.length,0);
 const result=new Float32Array(n);let offset=0;
 for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}
 return result;
}

// Accuracy is only a proxy for intelligibility, never a voice-identity score.
// A batch model with RTF < 1 is faster than audio duration, not streaming ASR.
export async function benchmarkVoiceLoop({
 recognizer,voice,reference,playerFactory,fixtures,phrase,
 clock=()=>performance.now(),maxWordError=.10,maxRtf=1,maxFirstAudioMs=1000
}){
 if(!recognizer?.load||!recognizer?.recognize||!voice?.warm||!voice?.generate||!playerFactory||
    !Array.isArray(fixtures)||!fixtures.length||typeof phrase!=="string"||!phrase.trim())
  throw Error("Missing voice-loop benchmark dependency");
 const started=clock();await recognizer.load();const hearingLoadMs=clock()-started;
 const tests=[];
 async function recognize(pcm,expected,label){
  assertAudio(pcm,RATE,label);
  const t=clock(),text=await recognizer.recognize(pcm),elapsedMs=clock()-t;
  if(typeof text!=="string")throw Error("Invalid recognition result");
  const duration=pcm.length/RATE,wer=wordError(expected,text);
  const rtf=elapsedMs/(1000*duration);
  return {label,duration,elapsedMs,rtf,wer,pass:expected.trim()?wer!==null&&wer<=maxWordError&&rtf<=maxRtf:!text.trim()&&rtf<=maxRtf};
 }
 for(const item of fixtures){
  if(typeof item.expected!=="string"||typeof item.label!=="string")throw Error("Invalid annotation");
  tests.push(await recognize(item.pcm,item.expected,item.label));
 }
 const voiceStart=clock();await voice.warm(reference);const voiceLoadMs=clock()-voiceStart;
 let firstChunkMs=null;const chunks=[],generationStart=clock();
 const player=playerFactory();
 try{
  const generation=await voice.generate(phrase,pcm=>{
   if(!(pcm instanceof Float32Array)||!pcm.length||pcm.some(x=>!Number.isFinite(x)||Math.abs(x)>1.01))throw Error("Invalid generated PCM");
   if(firstChunkMs===null)firstChunkMs=clock()-generationStart;
   chunks.push(pcm.slice());player.push(pcm);
  });
  const generationMs=clock()-generationStart;
  const played=await player.drain();
  if(!generation.ok||!played||!chunks.length)throw Error("Voice generation or playback failed");
  const output=join(chunks);
  assertAudio(output,OUTPUT_RATE,"generated");
  if(!output.some(x=>Math.abs(x)>.0001))throw Error("Generated audio is silent");
  // Transcribe the exact generated PCM only after playback to avoid contention.
  const loop=await recognize(to16k(output,OUTPUT_RATE),phrase,"Generated speech loopback");
  const audioSeconds=output.length/OUTPUT_RATE,rtf=generationMs/(1000*audioSeconds);
  const gaps=player.underruns;
  const speech={audioSeconds,generationMs,rtf,firstChunkMs,gaps,loopbackWer:loop.wer,
    pass:rtf<=maxRtf&&firstChunkMs!==null&&firstChunkMs<=maxFirstAudioMs&&gaps===0&&loop.wer!==null&&loop.wer<=maxWordError};
  return {hearingLoadMs,voiceLoadMs,tests,loop,speech,pass:tests.every(t=>t.pass)&&speech.pass,
    scope:"Batch ASR throughput and generated PCM loopback; physical audio, streaming and speaker identity require separate validation."};
 }catch(error){player.cancel();throw error;}
}
