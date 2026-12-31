import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parse} from "acorn";
import "../release-voice-lab.js";
import {createDuplexEngine} from "../duplex-engine.mjs";
import {advanceCognition} from "../continuous-cognition.mjs";
const {createVoiceLab,wordErrors,phrases}=globalThis.AlfredReleaseVoiceLab;
test("WER exposes the reported greeting hallucination instead of calling it success",()=>{
 assert.deepEqual(wordErrors("Hey Alfred.","HEY, Alfred!"),{errors:0,words:2,exact:true});
 assert.equal(wordErrors("Hey Alfred.","we've got a lot of things to do").errors,8);
 assert.equal(wordErrors("one two three","one").errors,2);
});
test("test records real measured samples, missing phrases, cutouts, and no invented latency",()=>{
 const lab=createVoiceLab();lab.start("iPhone 17 Pro");
 const first=lab.begin("hey Alfred");assert.ok(first);assert.equal(lab.begin("other"),null);
 assert.equal(lab.finish(first,{scheduledMs:880,transcriptMs:200,schedulingGaps:0},true),true);lab.rate(true);lab.next();
 const second=lab.begin("Can you hear me now?");lab.finish(second,{scheduledMs:1320,transcriptMs:450,schedulingGaps:2},true);lab.rate(false);lab.next();
 lab.missed();const result=lab.snapshot();
 assert.equal(result.completed,3);assert.equal(result.exact,2);assert.equal(result.p50,880);assert.equal(result.p95,1320);
 assert.equal(result.latencySamples,2);assert.equal(result.rated,2);assert.equal(result.clear,1);assert.equal(result.cutouts,1);assert.equal(result.gaps,2);
 assert.ok(result.wordErrorRate>0);assert.ok(!result.canRate);lab.stop();assert.equal(lab.snapshot().completed,0);assert.equal(lab.snapshot().latestHeard,"");
});
test("stale asynchronous playback, repeated trials, and unmeasured audio are rejected",()=>{
 const lab=createVoiceLab();lab.start("13 mini");const j=lab.begin(phrases[0]);lab.stop();
 assert.equal(lab.finish(j,{scheduledMs:1},true),false);
 lab.start("13 mini");assert.equal(lab.finish(j,{},true),false);const fresh=lab.begin(phrases[0]);
 lab.finish(fresh,{scheduledMs:null},false,true);lab.rate(true);assert.equal(lab.snapshot().interrupted,1);
 assert.equal(lab.snapshot().rated,0);assert.equal(lab.snapshot().latencySamples,0);assert.equal(lab.snapshot().p95,null);
 const generation=lab.generation;lab.next();assert.notEqual(lab.generation,generation);
});
test("capture generations prevent queued test audio from becoming a live command; verification remains first",async()=>{
 const lab=createVoiceLab();const replies=[];let finishVerify;
 const engine=createDuplexEngine({verify:()=>new Promise(r=>finishVerify=r),recognize:x=>x,
  route:(text,metadata)=>{if(lab.active){metadata.job=lab.begin(text);return metadata.job?text:false;}return text;},
  respond:(text,_signal,metadata)=>replies.push(metadata.job?"test":"normal")});
 engine.start();lab.start("17 Pro");let generation=lab.generation;
 let pending=engine.submit("open BatNav",()=>generation!==lab.generation);
 lab.stop();finishVerify(true);assert.equal(await pending,false);assert.deepEqual(replies,[]);
 lab.start("17 Pro");generation=lab.generation;
 pending=engine.submit("open BatNav",()=>generation!==lab.generation);finishVerify(false);assert.equal(await pending,false);assert.deepEqual(replies,[]);
 pending=engine.submit("Hey Alfred.",()=>generation!==lab.generation);finishVerify(true);assert.equal(await pending,true);assert.deepEqual(replies,["test"]);engine.stop();
});
test("functional cognition does not treat delivery as answer correctness or authorize actions",()=>{
 const goals=[{id:"voice-delivery",authorized:true,priority:1}];
 const event={id:"o",at:100000,type:"observation",goalId:"voice-delivery"};
 const a=advanceCognition({},event,goals),b=advanceCognition(a,event,goals);
 assert.equal(a,b);assert.equal(a.assessment.selected.requiresApproval,true);
 assert.equal(a.assessment.selected.action,"propose");
 const c=advanceCognition(b,{id:"result",at:100001,type:"outcome",status:"success",goalId:"voice-delivery"},goals);
 assert.equal(c.predictions["voice-delivery"].success,2);assert.equal(c.predictions["answer-correctness"],undefined);
 assert.equal(advanceCognition(c,{id:"revoked",at:100002,type:"tick"},[]).assessment.selected,null);
});
test("browser scripts parse, use the existing duplex path and keep the test out of normal reply routing",()=>{
 const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
 for(const [,attrs,code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
  if(/\bsrc\s*=/.test(attrs))continue;
  parse(code,{ecmaVersion:"latest",sourceType:/type=["']module["']/.test(attrs)?"module":"script"});
 }
 assert.match(html,/release-voice-lab\.js\?v=1/);
 assert.match(html,/metadata\.releaseTestJob\?playReleaseVoiceTrial\(id,signal,metadata\):submitVoiceTurn/);
 assert.match(html,/capturedGeneration!==releaseVoiceLab\.generation\|\|rejectEcho\(text\)/);
 const testFn=html.slice(html.indexOf("async function playReleaseVoiceTrial"),html.indexOf('el("release-test-start").onclick'));
 assert.doesNotMatch(testFn,/brain\.|reportRuntimeEvent|fetch\(/);
 assert.match(html,/if\(releaseVoiceLab\.active\|\|!active/);
 assert.match(html,/if\(micGraphReady&&hearingLoaded&&!enrolling/);
 assert.match(html,/if\(releaseVoiceLab\.active\)\{releaseVoiceLab\.stop\(\);refreshVoiceLab\(\);\}/);
 assert.match(readFileSync(new URL("../.assetsignore",import.meta.url),"utf8"),/!\/release-voice-lab\.js/);
});
