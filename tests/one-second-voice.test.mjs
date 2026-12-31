import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {createDuplexEngine} from "../duplex-engine.mjs";
import "../pocket-voice-core.js";
import "../speech-queue.js";
const {StreamPlayer,createTurnMetrics,RATE}=globalThis.AlfredPocketVoice;
function audioClock(){
 let ms=0;const nodes=[];
 const context={
  get currentTime(){return ms/1000;},destination:{},
  createBuffer(channels,length,rate){const samples=new Float32Array(length);return {duration:length/rate,getChannelData:()=>samples};},
  createBufferSource(){const node={connect(){},disconnect(){},start(at){node.at=at;nodes.push(node);},stop(){node.stopped=true;}};return node;}
 };
 return {context,nodes,clock:()=>ms,at(n){ms=n;},finish(){for(const n of nodes)n.onended?.();}};
}
const pcm=ms=>new Float32Array(Math.round(RATE*ms/1000)).fill(.02);
const round=n=>Math.round(n*1000);
function jitterScenario(Player){
 const a=audioClock(),p=new Player(a.context,{stable:true,lead:.015,clock:a.clock});
 for(const [at,len] of [[50,300],[100,300],[690,250],[825,250]]){a.at(at);p.push(pcm(len));}
 a.at(900);p.endPhrase();
 let gap=0;
 for(let i=1;i<a.nodes.length;i++)gap+=Math.max(0,a.nodes[i].at-a.nodes[i-1].at-a.nodes[i-1].buffer.duration);
 return {a,p,gapMs:round(gap)};
}
test("ready audio arriving near the boundary stays contiguous instead of buffering the phrase",async()=>{
 const {a,p,gapMs}=jitterScenario(StreamPlayer);
 assert.equal(gapMs,0);
 assert.equal(p.underruns,0);
 assert.equal(a.nodes.length,3);
 assert.equal(round(a.nodes[0].at),115);
 const done=p.drain();a.finish();assert.equal(await done,true);
});
test("a short next phrase keeps the prior scheduled end even with <15 ms remaining",()=>{
 const a=audioClock(),p=new StreamPlayer(a.context,{stable:true,lead:.015,clock:a.clock});
 a.at(1000);p.notBefore=1.008;p.push(pcm(200));p.endPhrase();
 assert.equal(round(a.nodes[0].at),1008);
 assert.equal(p.underruns,0);
});
test("genuine starvation is counted, never misrepresented as continuous audio",()=>{
 const a=audioClock(),p=new StreamPlayer(a.context,{stable:true,lead:.015,clock:a.clock});
 a.at(50);p.push(pcm(300));a.at(100);p.push(pcm(300));
 a.at(1000);p.push(pcm(250));a.at(1200);p.endPhrase();
 assert.equal(p.underruns,1);
 assert.ok(a.nodes[1].at>a.nodes[0].at+a.nodes[0].buffer.duration);
});
test("barge-in stops scheduled sources and causes drain to fail",async()=>{
 const a=audioClock(),p=new StreamPlayer(a.context,{stable:true,lead:.015,clock:a.clock});
 p.push(pcm(200));p.endPhrase();const done=p.drain();p.cancel();
 assert.ok(a.nodes.every(n=>n.stopped));
 assert.equal(await done,false);
});
test("two completed sentences can be prefetched, ordered, with no repeats on finish",async()=>{
 const texts=[];
 const early=new globalThis.AlfredEarlySpeech((s,previous)=>{texts.push([s,previous]);return true;});
 early.update("Dr. Lee is ready. We can proceed. A third sentence is");
 assert.deepEqual(texts,[["Dr. Lee is ready.",""],["We can proceed.","Dr. Lee is ready."]]);
 assert.equal(await early.finish("Dr. Lee is ready. We can proceed. A third sentence is next."),true);
 assert.deepEqual(texts.map(t=>t[0]),["Dr. Lee is ready.","We can proceed.","A third sentence is next."]);
});
test("never replay changed final text or speak bibliography headings",async()=>{
 let n=0;
 const early=new globalThis.AlfredEarlySpeech(()=>{n++;return true;});
 early.update("Sources: example.org. More sources.");assert.equal(n,0);
 early.update("The appointment is at noon. ");assert.equal(n,1);
 assert.equal(await early.finish("The appointment is at one."),false);assert.equal(n,1);
});
test("timing includes listening delay and counts inter-sentence gaps without private content",()=>{
 let now=1000;const m=createTurnMetrics(1000,{clock:()=>now});
 now=1380;m.transcript();now=1700;m.text();now=1850;m.schedule({at:1.08,end:1.5,now:1});
 assert.deepEqual(m.snapshot(),{targetMs:1000,transcriptMs:380,firstTextMs:700,scheduledMs:930,withinTarget:true,schedulingGaps:0,gapMs:0});
 now=2400;m.schedule({at:1.65,end:2,now:1.6});
 assert.equal(m.snapshot().schedulingGaps,1);assert.equal(m.snapshot().gapMs,150);
 const late=createTurnMetrics(1000,{clock:()=>now});
 late.schedule({at:1,end:2,now:1});assert.equal(late.snapshot().withinTarget,false);
 assert.equal(createTurnMetrics(null).snapshot().scheduledMs,null);
});
test("speech end timestamp accompanies only accepted owner-verified turns",async()=>{
 const seen=[]; let approved=false,recognition=0;
 const engine=createDuplexEngine({verify:async()=>({matched:approved}),recognize:async()=>{recognition++;return "Hello Alfred";},respond:(t,s,meta)=>seen.push(meta)});
 engine.start();const frames=[pcm(200)];frames.speechEndedAt=1000;
 assert.equal(await engine.submit(frames),false);assert.equal(recognition,0);
 approved=true;assert.equal(await engine.submit(frames),true);
 assert.deepEqual(seen,[{ownerVerified:true,speechEndedAt:1000}]);engine.stop();
});
test("timestamp and faster clean endpoint only follow a completed simple preview",()=>{
 const scope={performance,console};
 vm.createContext(scope);vm.runInContext(readFileSync(new URL("../voice-capture.js",import.meta.url),"utf8")+"\nthis.detector=createUtteranceDetector;",scope);
 let now=0;const d=scope.detector(16000,{clock:()=>now,preview:()=>()=>true});
 const frame=()=>new Float32Array(512);
 for(let i=0;i<8;i++){now+=32;const f=frame();for(let j=0;j<f.length;j++)f[j]=Math.sin(j*.2)*(.04+i*.003);assert.equal(d.push(f),null);}
 const end=now;let result;
 for(let i=0;i<15&&!result;i++){now+=32;result=d.push(frame());}
 assert.ok(result);assert.equal(result.speechEndedAt,end);assert.equal(now-end,320);
 const unsimple=scope.detector(16000,{clock:()=>now,preview:()=>()=>false});
 for(let i=0;i<8;i++){now+=32;const f=frame();for(let j=0;j<f.length;j++)f[j]=Math.sin(j*.2)*(.04+i*.003);unsimple.push(f);}
 for(let i=0;i<10;i++){now+=32;assert.equal(unsimple.push(frame()),null);}
});
