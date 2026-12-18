import test from "node:test";
import assert from "node:assert/strict";
import {createAdaptiveListener,createLocalQueue,rememberCorrection,cleanCorrections,correctionSuggestion} from "../listening-core.js";

const frame=(level,size=160)=>new Float32Array(size).fill(level);
const calibrate=(detector,level=.002)=>{let result;for(let i=0;i<44;i++)result=detector.push(frame(level));assert.equal(result.state,"listening");};
test("calibration suppresses steady ambient input and no clip is sent for silence",()=>{
 const detector=createAdaptiveListener(16000);calibrate(detector,.012);
 for(let i=0;i<500;i++){const r=detector.push(frame(.012));assert.equal(r.clip,null);assert.equal(r.state,"listening");}
});
test("short answers are detected hands-free, with pre-roll and trimmed tail",()=>{
 const detector=createAdaptiveListener(16000);calibrate(detector);
 for(let i=0;i<35;i++)detector.push(frame(.002));
 for(let i=0;i<25;i++)assert.equal(detector.push(frame(.07)).clip,null);
 let clip;
 for(let i=0;i<60&&!clip;i++)clip=detector.push(frame(.002)).clip;
 assert.ok(clip);assert.ok(clip.endpointMs>=500&&clip.endpointMs<=530);
 assert.ok(clip.durationMs>=550&&clip.durationMs<=900);
 assert.equal(clip.audio.length,clip.durationMs*16);
 assert.equal(clip.forced,false);
 assert.equal(detector.speaking,false);
});
test("normal mid-sentence pause does not trigger inference",()=>{
 const d=createAdaptiveListener(16000);calibrate(d);
 for(let i=0;i<50;i++)d.push(frame(.071));
 for(let i=0;i<58;i++)assert.equal(d.push(frame(.002)).clip,null);
 for(let i=0;i<65;i++)assert.equal(d.push(frame(.062)).clip,null);
 let clip;for(let i=0;i<80&&!clip;i++)clip=d.push(frame(.002)).clip;
 assert.ok(clip&&clip.durationMs>1500);
});
test("brief impulse and weak noise do not become utterances",()=>{
 const d=createAdaptiveListener(16000);calibrate(d);
 for(let i=0;i<6;i++)d.push(frame(.8));
 for(let i=0;i<100;i++)assert.equal(d.push(frame(.002)).clip,null);
 assert.equal(d.speaking,false);
});
test("bounded clips cannot grow indefinitely",()=>{
 const d=createAdaptiveListener(16000);calibrate(d);
 let clip;for(let i=0;i<1800&&!clip;i++)clip=d.push(frame(.08)).clip;
 assert.ok(clip&&clip.forced&&clip.audio.length<=273000);
});
test("inference queue excludes stale results after cancellation and preserves metrics",()=>{
 let time=1000;const sent=[],results=[],errors=[],overflow=[];
 const createClip=()=>({audio:new Float32Array(4000),endpointMs:510,durationMs:650,forced:false});
 const q=createLocalQueue({send:(payload,transfer)=>{assert.equal(transfer[0],payload.audio.buffer);sent.push(payload);},onResult:r=>results.push(r),onError:e=>errors.push(e),onOverflow:()=>overflow.push(1),now:()=>time,maxPending:1});
 assert.equal(q.push(createClip(),"first"),true);
 time+=100;assert.equal(q.push(createClip(),"queued"),true);
 assert.equal(q.push(createClip(),"overflow"),false);
 assert.equal(overflow.length,1);
 assert.equal(sent.length,1);
 q.cancel();
 time+=100;assert.equal(q.push(createClip(),"new"),true);
 time+=100;assert.equal(q.receive({type:"result",id:sent[0].id,text:"old",elapsed:200}),true);
 assert.equal(results.length,0);assert.equal(sent.length,2);
 time+=200;
 q.receive({type:"result",id:sent[1].id,text:"new",elapsed:180});
 assert.deepEqual(results,[{text:"new",inferenceMs:180,endpointMs:510,durationMs:650,queuedMs:100,turnMs:810,forced:false,expected:"new"}]);
 assert.deepEqual(errors,[]);
 assert.equal(q.busy,false);
});
test("model errors recover the local queue without reporting fabricated transcripts",()=>{
 const sent=[],results=[],errors=[];const clip={audio:new Float32Array(8),endpointMs:500,durationMs:600};
 const q=createLocalQueue({send:data=>sent.push(data),onResult:r=>results.push(r),onError:e=>errors.push(e)});
 q.push(clip);q.push(clip);
 assert.equal(q.receive({type:"error",id:sent[0].id,message:"inference failed"}),true);
 assert.deepEqual(errors,["inference failed"]);assert.equal(sent.length,2);
 assert.equal(q.receive({type:"result",id:999,text:"invalid"}),false);assert.equal(results.length,0);
});
test("remembered corrections require explicit distinct phrases and never replace unrelated text",()=>{
 let memory=rememberCorrection([],"Outside check my calendar","Alfred check my calendar");
 assert.equal(correctionSuggestion(memory,"outside, check my calendar."),"Alfred check my calendar");
 assert.equal(correctionSuggestion(memory,"Outside check my calendar tomorrow"),"");
 memory=rememberCorrection(memory,"Outside check my calendar","Alfred, check my calendar.");
 assert.equal(memory.length,1);
 assert.equal(correctionSuggestion(memory,"Outside check my calendar"),"Alfred, check my calendar.");
 assert.throws(()=>rememberCorrection(memory,"same","Same!"));
 assert.equal(cleanCorrections([{heard:"a",intended:42}]).length,0);
});
