import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {transcribeConversation} from "../conversation-transcription.js";

const source=await readFile(new URL("../voice-capture.js",import.meta.url),"utf8");
const {encodeUtteranceWav,createHandsfreeLifecycle,createUtteranceDetector}=new Function(source+"\nreturn {encodeUtteranceWav,createHandsfreeLifecycle,createUtteranceDetector}")();
const clip=(amplitude=.04,rate=48000)=>encodeUtteranceWav([new Float32Array(rate).fill(amplitude)],rate);
const req=(body=clip(),headers={},method="POST")=>new Request("https://alfred.example/api/voice-transcribe",{
 method,headers:{Origin:"https://alfred.example","Content-Type":"audio/wav",...headers},...(method==="POST"?{body}:{})});
const fakeEnv=run=>({AI:{run},OPENAI_API_KEY:"must-not-be-used"});
test("PCM resampling averages input samples and emits valid canonical WAV",()=>{
 const buffer=encodeUtteranceWav([new Float32Array([.3,.6,.9,-.3,-.6,-.9])],48000);
 const v=new DataView(buffer);
 assert.equal(buffer.byteLength,48);
 assert.equal(v.getUint32(24,true),16000);
 assert.equal(v.getUint32(40,true),4);
 assert.ok(Math.abs(v.getInt16(44,true)/32767-.6)<.001);
 assert.ok(Math.abs(v.getInt16(46,true)/32768+.6)<.001);
});
test("Cloudflare-hosted Whisper receives only bounded audio and contextual terms",async()=>{
 let calls=0;
 const response=await transcribeConversation(req(),fakeEnv(async(model,options)=>{
   calls++;
   assert.equal(model,"@cf/openai/whisper-large-v3-turbo");
   assert.equal(options.language,"en");
   assert.equal(options.task,"transcribe");
   assert.equal(options.vad_filter,true);
   assert.match(options.initial_prompt,/Alfred, Batcomputer/);
   assert.equal(Buffer.from(options.audio,"base64").length,32044);
   assert.equal(options.beam_size,3);
   assert.equal(options.condition_on_previous_text,false);
   assert.equal(Object.keys(options).sort().join(","),"audio,beam_size,condition_on_previous_text,initial_prompt,language,task,vad_filter");
   return {text:"Alfred, take a note: charge the Batphone.",segments:[{text:"Alfred, take a note: charge the Batphone.",no_speech_prob:.03,avg_logprob:-.2}]};
 }));
 assert.equal(calls,1);
 assert.match(response.headers.get("Server-Timing"),/^whisper;dur=\d+$/);
 assert.deepEqual(await response.json(),{text:"Alfred, take a note: charge the Batphone."});
});
test("silence, malformed audio, oversized clips, foreign origins, and speaker bypass are rejected locally",async()=>{
 const env=fakeEnv(()=>{throw Error("provider should not be contacted");});
 assert.deepEqual(await (await transcribeConversation(req(clip(0)),env)).json(),{text:""});
 assert.equal((await transcribeConversation(req(new Uint8Array(5000)),env)).status,400);
 assert.equal((await transcribeConversation(req(new Uint8Array(700000)),env)).status,413);
 assert.equal((await transcribeConversation(req(clip(),{Origin:"https://wrong.example"}),env)).status,403);
 assert.equal((await transcribeConversation(req(),{...env,ALFRED_SPEAKER_URL:"https://speaker.example"})).status,409);
 assert.equal((await transcribeConversation(req(),{OPENAI_API_KEY:"unused"})).status,503);
 assert.equal((await transcribeConversation(req(clip(),{},"GET"),env)).status,405);
});
test("no-speech hallucination, prompt repetition and provider failures cannot become commands",async()=>{
 for(const result of [
  {text:"write a note",segments:[{text:"write a note",no_speech_prob:.91,avg_logprob:-1.5}]},
  {text:"Alfred, Batcomputer, BatCalendar, BatNav, BatVision, Honolulu.",segments:[{text:"prompt echo",no_speech_prob:.05,avg_logprob:-.2}]}
 ])assert.deepEqual(await (await transcribeConversation(req(),fakeEnv(async()=>result))).json(),{text:""});
 const failed=await transcribeConversation(req(),fakeEnv(async()=>{throw Object.assign(Error("429"),{status:429})}));
 assert.equal(failed.status,503);
 assert.match((await failed.json()).error,/usage limit/);
 const invalid=await transcribeConversation(req(),fakeEnv(async()=>({unexpected:true})));
 assert.equal(invalid.status,502);
});
test("hands-free starts automatically, suspends in background, resumes online, respects persistent pause",()=>{
 let visible=true,online=true,active=false,paused=false;const events=[];
 const controller=createHandsfreeLifecycle({canStart:()=>visible&&online,isActive:()=>active,isPaused:()=>paused,setPaused:value=>paused=value,start:manual=>{active=true;events.push(manual?"manual":"auto");},stop:()=>{active=false;events.push("stop");}});
 controller.resume();controller.resume();assert.deepEqual(events,["auto"]);
 visible=false;controller.suspend();controller.resume();assert.equal(active,false);
 visible=true;controller.resume();assert.equal(active,true);
 online=false;controller.suspend();controller.resume();assert.equal(active,false);
 online=true;controller.resume();
 controller.toggle();assert.equal(paused,true);
 controller.resume();assert.equal(active,false);
 controller.toggle();assert.equal(paused,false);assert.equal(active,true);
 assert.deepEqual(events,["auto","stop","auto","stop","auto","stop","manual"]);
});


test("clear, short speech uses a faster two-beam decode without a second VAD; ambiguous and long clips retain VAD",async()=>{
 const create=(duration,quietSeconds)=>{
  const frames=new Float32Array(16000*duration);
  for(let i=0;i<frames.length;i++)frames[i]=(i<quietSeconds*16000||i>(duration-.18)*16000)?0:.07*Math.sin(i*.1);
  return encodeUtteranceWav([frames],16000);
 };
 for(const [audio,fast] of [[create(2,.3),true],[clip(.04),false],[create(10,.5),false]]){
  const result=await transcribeConversation(req(audio),fakeEnv(async(_,options)=>{
   assert.equal(options.vad_filter,!fast);
   assert.equal(options.beam_size,fast?2:3);
   return {text:"Hello Alfred",segments:[{text:"Hello Alfred",no_speech_prob:0,avg_logprob:-.2}]};
  }));
  assert.equal(result.status,200);
 }
});
test("fast end detection saves time for brief replies but keeps a normal mid-sentence pause and preserves verified timing",()=>{
 const frame=v=>new Float32Array(160).fill(v);
 const tail=fast=>{
  const detector=createUtteranceDetector(16000,{fast});
  for(let i=0;i<30;i++)detector.push(frame(.001));
  for(let i=0;i<23;i++)detector.push(frame(.06));
  for(let n=1;n<=100;n++)if(detector.push(frame(.001)))return n;
  throw Error("never finalized");
 };
 assert.ok(tail(true)<=50);
 assert.ok(tail(false)>=70);
 const detector=createUtteranceDetector(16000,{fast:true});
 for(let i=0;i<45;i++)detector.push(frame(.06));
 for(let i=0;i<55;i++)assert.equal(detector.push(frame(.001)),null);
 for(let i=0;i<40;i++)assert.equal(detector.push(frame(.06)),null);
 let result;
 for(let i=0;i<75&&!result;i++)result=detector.push(frame(.001));
 assert.ok(result,"combined sentence should finalize");
});
