import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {transcribeConversation} from "../conversation-transcription.js";

const source=await readFile(new URL("../voice-capture.js",import.meta.url),"utf8");
const {encodeUtteranceWav,createHandsfreeLifecycle}=new Function(source+"\nreturn {encodeUtteranceWav,createHandsfreeLifecycle}")();
const clip=(amplitude=.04,rate=48000)=>encodeUtteranceWav([new Float32Array(rate).fill(amplitude)],rate);
const req=(body=clip(),headers={},method="POST")=>new Request("https://alfred.example/api/voice-transcribe",{
 method,headers:{Origin:"https://alfred.example","Content-Type":"audio/wav",...headers},...(method==="POST"?{body}:{})});
const env={OPENAI_API_KEY:"fake"};
test("PCM resampling averages input samples and emits valid canonical WAV",()=>{
 const buffer=encodeUtteranceWav([new Float32Array([.3,.6,.9,-.3,-.6,-.9])],48000);
 const v=new DataView(buffer);
 assert.equal(buffer.byteLength,48);
 assert.equal(v.getUint32(24,true),16000);
 assert.equal(v.getUint32(40,true),4);
 assert.ok(Math.abs(v.getInt16(44,true)/32767-.6)<.001);
 assert.ok(Math.abs(v.getInt16(46,true)/32768+.6)<.001);
});
test("Whisper receives only the bounded audio clip and contextual terms",async()=>{
 let calls=0;
 const response=await transcribeConversation(req(),env,async(url,options)=>{
   calls++;
   assert.equal(url,"https://api.openai.com/v1/audio/transcriptions");
   assert.equal(options.headers.Authorization,"Bearer fake");
   const form=options.body;
   assert.equal(form.get("model"),"whisper-1");
   assert.equal(form.get("language"),"en");
   assert.equal(form.get("response_format"),"verbose_json");
   assert.match(form.get("prompt"),/Alfred, Batcomputer/);
   assert.equal(form.get("file").size,32044);
   return Response.json({text:"Alfred, take a note: charge the Batphone.",segments:[{text:"Alfred, take a note: charge the Batphone.",no_speech_prob:.03,avg_logprob:-.2}]});
 });
 assert.equal(calls,1);
 assert.deepEqual(await response.json(),{text:"Alfred, take a note: charge the Batphone."});
});
test("silence, malformed audio, oversized clips, foreign origins, and speaker bypass are rejected locally",async()=>{
 const never=()=>{throw Error("provider should not be contacted");};
 assert.deepEqual(await (await transcribeConversation(req(clip(0)),env,never)).json(),{text:""});
 assert.equal((await transcribeConversation(req(new Uint8Array(5000)),env,never)).status,400);
 assert.equal((await transcribeConversation(req(new Uint8Array(700000)),env,never)).status,413);
 assert.equal((await transcribeConversation(req(clip(),{Origin:"https://wrong.example"}),env,never)).status,403);
 assert.equal((await transcribeConversation(req(),{...env,ALFRED_SPEAKER_URL:"https://speaker.example"},never)).status,409);
 assert.equal((await transcribeConversation(req(),{},never)).status,503);
 assert.equal((await transcribeConversation(req(clip(),{},"GET"),env,never)).status,405);
});
test("no-speech hallucination, prompt repetition and provider failures cannot become commands",async()=>{
 for(const result of [
  {text:"write a note",segments:[{text:"write a note",no_speech_prob:.91,avg_logprob:-1.5}]},
  {text:"Conversation in English. Alfred, Batcomputer, BatCalendar, BatNav, BatVision, Honolulu.",segments:[{text:"prompt echo",no_speech_prob:.05,avg_logprob:-.2}]}
 ])assert.deepEqual(await (await transcribeConversation(req(),env,async()=>Response.json(result))).json(),{text:""});
 const failed=await transcribeConversation(req(),env,async()=>new Response("bad",{status:429}));
 assert.equal(failed.status,503);
 assert.match((await failed.json()).error,/rate limited/);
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
