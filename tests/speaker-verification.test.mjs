import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {speakerRequest} from "../speaker-verification.js";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
const env={ALFRED_SPEAKER_URL:"https://speaker.example/",ALFRED_SPEAKER_TOKEN:"t".repeat(32)};
function req(action,body){return new Request("https://alfred.example/api/speaker/"+action,{method:"POST",headers:{Origin:"https://alfred.example",...(body?{"Content-Type":"audio/wav"}:{})},body});}
const audio=new Uint8Array(48);
const json=(body,status=200)=>Response.json(body,{status});
test("verified owner can interrupt without a cue; unknown voice retains guard",()=>{
 assert.equal(context.classifyAlfredTurn("read my notes",{protectedPlayback:true,ownerVerified:true}).action,"submit");
 assert.equal(context.classifyAlfredTurn("read my notes",{protectedPlayback:true}).action,"ignore");
 assert.equal(context.classifyAlfredTurn("read my notes",{protectedPlayback:true,ownerVerified:true,spoken:["read my notes"]}).action,"ignore");
 assert.equal(context.classifyAlfredTurn("okay",{protectedPlayback:true,ownerVerified:true}).action,"ignore");
});
test("unconfigured status is explicit and partial configuration fails",async()=>{
 assert.deepEqual(await (await speakerRequest(req("status"),{})).json(),{configured:false});
 assert.equal((await speakerRequest(req("status"),{ALFRED_SPEAKER_URL:env.ALFRED_SPEAKER_URL})).status,503);
});
test("unknown speaker never reaches transcription",async()=>{
 let count=0;
 const out=await speakerRequest(req("turn",audio),env,async(url,options)=>{count++;assert.equal(new URL(url).pathname,"/verify");assert.equal(options.headers.Authorization,"Bearer "+env.ALFRED_SPEAKER_TOKEN);return json({matched:false})});
 assert.equal(count,1);assert.deepEqual(await out.json(),{matched:false});
});
test("matched owner receives verification proof only; rejected speakers never pass",async()=>{
 for(const matched of [true,false]){
  let count=0;
  const out=await speakerRequest(req("turn",audio),env,async(url,options)=>{
   count++;
   assert.equal(new URL(url).pathname,"/verify");
   assert.equal(options.headers.Authorization,"Bearer "+env.ALFRED_SPEAKER_TOKEN);
   assert.equal(options.body.size,audio.length);
   return json({matched});
  });
  assert.equal(count,1);
  assert.deepEqual(await out.json(),{matched});
 }
});
test("invalid service result, failure and foreign origin fail closed",async()=>{
 for(const response of [json({matched:"true"}),json({},503)]){
  let count=0;const out=await speakerRequest(req("turn",audio),env,async()=>{count++;return response});
  assert.equal(out.status,503);assert.equal(count,1);
 }
 const foreign=new Request("https://alfred.example/api/speaker/turn",{method:"POST",headers:{Origin:"https://elsewhere.example"},body:audio});
 assert.equal((await speakerRequest(foreign,env,()=>{throw Error("should not fetch")})).status,403);
});
test("enrollment does not send recording to transcription",async()=>{
 let count=0;
 const out=await speakerRequest(req("enroll",audio),env,async url=>{count++;assert.equal(new URL(url).pathname,"/enroll");return json({enrolled:true})});
 assert.equal(count,1);assert.deepEqual(await out.json(),{configured:true,enrolled:true});
});
const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
test("browser preserves enrolled owner verification and supports unconfigured local hearing",()=>{
 assert.match(html,/speaker\.enrolled!==true/);
 assert.match(html,/speaker\.configured!==true&&localStorage\.getItem\("alfred-owner-enrolled"\)==="1"/);
 assert.match(html,/verify:frames=>verifiedMode\?ownerSpeakerRequest\("turn"[^\n]+:true/);
 assert.match(html,/route:\(text,metadata\)=>\{[\s\S]*?return handleAlfredTranscript\(id,text,metadata.ownerVerified\);\s*\}/);
 assert.match(html,/import\("\.\/auditory-recognizer\.mjs(?:\?v=[a-zA-Z0-9-]+)?"\)/);
 assert.match(html,/recognize:frames=>recognizer\.recognize\(localAudio\(frames\)\)/);
 assert.doesNotMatch(html,/parallelLocalRecognition\s*:\s*true/);
 assert.doesNotMatch(html,/api\/live-transcribe|voiceParams\.get\("auditory"\)/);
 assert.match(html,/captureSpeakerAbort\?\.abort\(\)/);
});
