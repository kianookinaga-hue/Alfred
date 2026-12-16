import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import {speakerRequest} from "../speaker-verification.js";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
const env={ALFRED_SPEAKER_URL:"https://speaker.example/",ALFRED_SPEAKER_TOKEN:"t".repeat(32),ELEVENLABS_API_KEY:"fake"};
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
test("matched owner uses same WAV for Scribe and rejects multiple speakers",async()=>{
 for(const mixed of [false,true]){
  let count=0;
  const out=await speakerRequest(req("turn",audio),env,async(url,options)=>{
   if(++count===1)return json({matched:true});
   assert.equal(new URL(url).hostname,"api.elevenlabs.io");
   assert.equal(options.body.get("model_id"),"scribe_v2");
   assert.equal(options.body.get("diarize"),"true");
   assert.equal(options.body.get("file").size,audio.length);
   return json({text:"read notes",words:[{type:"word",speaker_id:"s1"},{type:"word",speaker_id:mixed?"s2":"s1"}]});
  });
  assert.equal(count,2);
  assert.deepEqual(await out.json(),mixed?{matched:false}:{matched:true,text:"read notes"});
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
test("browser selects recognition automatically and cannot fall through to live socket after enrollment",()=>{
 assert.match(html,/speaker\.configured!==true&&localStorage\.getItem\("alfred-owner-enrolled"\)==="1"/);
 assert.match(html,/manualVoiceArmed=speaker\.configured===false/);
 assert.doesNotMatch(html,/if\(!verifiedMode\)connect\(\)/);
 assert.match(html,/handleAlfredTranscript\(id,result\.text,true\)/);
 assert.match(html,/captureSpeakerAbort\?\.abort\(\)/);
});

test("playback gate blocks speaker echo and invalidates delayed results",()=>{
 const g=context.createPlaybackGate();
 assert.equal(g.update(0,false),false);
 const token=g.epoch;
 assert.equal(g.update(100,true),true);
 assert.equal(g.update(300,true),true);
 assert.equal(g.update(350,false),true);
 assert.equal(g.update(1049,false),true);
 assert.equal(g.accepts(token,1050,false),false);
 assert.equal(g.accepts(g.epoch,1050,false),true);
});
test("hands-free voice rejects unverified transcripts and playback; noisy mode ignores unrelated lyrics",()=>{
 assert.equal(context.ownerVoiceAllowed(false,false),false);
 assert.equal(context.ownerVoiceAllowed(true,true),false);
 assert.equal(context.ownerVoiceAllowed(true,false),true);
 assert.equal(context.classifyAlfredFocus("jingle bells jingle bells",{focused:true}).action,"ignore");
 assert.equal(context.classifyAlfredFocus("Alfred read my notes",{focused:true}).action,"pass");
 assert.equal(context.classifyAlfredFocus("Alfred read my notes",{focused:true,spoken:["Alfred read my notes"]}).action,"ignore");
 assert.match(html,/const verified=ownerVoiceAllowed\(arguments\[2\]===true,protectedPlayback\)/);
 assert.match(html,/if\(!verified&&\(!manualVoiceArmed\|\|manualVoicePending\|\|protectedPlayback\)\)return/);
 assert.match(html,/playbackGate\.accepts\(captureEpoch/);
 assert.match(html,/if\(blocked\)\{detector\.reset\(\)/);
 assert.match(html,/let voiceFocusMode=true/);
});
