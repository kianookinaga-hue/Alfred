import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import "../pocket-voice-core.js";
import {prepareTurn} from "../alfred-core.mjs";
import {cleanRuntimeEvent} from "../persistent-runtime.js";
function simulate(trim,frames,times){
 let now=0,first=null,voiced=null,removed=0;const scheduled=[];
 const c={currentTime:0,destination:{},createBuffer(_,n,r){const data=new Float32Array(n);return {duration:n/r,getChannelData:()=>data}},createBufferSource(){return {connect(){},disconnect(){},start(at){scheduled.push({at,pcm:this.buffer.getChannelData(0).slice()});},stop(){}}}};
 const p=new AlfredPocketVoice.StreamPlayer(c,{stable:true,adaptiveStart:true,responsiveStart:true,trimOnset:trim,lead:.015,clock:()=>now,onFirst:at=>first=at,onVoiced:(_,at)=>voiced=at,onTrim:ms=>removed+=ms});
 for(let i=0;i<frames.length;i++){now=times[i];c.currentTime=now/1000;p.push(frames[i]);}
 p.endPhrase();const result={first,voiced,removed,underruns:p.underruns,scheduled};p.cancel();return result;
}
test("streaming near-silent lead-in is removed while voiced samples and buffer headroom remain",()=>{
 const pcm=new Float32Array(24000);pcm.fill(.0007,0,12000);pcm.fill(.1,12000);
 const frames=Array.from({length:5},(_,i)=>pcm.slice(i*4800,(i+1)*4800)),times=[200,240,280,320,360];
 const a=simulate(false,frames,times),b=simulate(true,frames,times);
 assert.ok(b.voiced<a.voiced-.25);assert.equal(b.removed,420);assert.equal(b.underruns,0);
 assert.equal(b.scheduled.flatMap(x=>Array.from(x.pcm)).filter(x=>x===pcm[12000]).length,12000);
 assert.ok(b.scheduled[0].pcm.length>=5760);
});
test("quiet consonant peak prevents trimming; entirely silent and ordinary active inputs do not get cut",()=>{
 const soft=new Float32Array(12000).fill(.0007);soft[100]=.005;soft.fill(.1,6000);
 for(const pcm of [soft,new Float32Array(12000),new Float32Array(12000).fill(.1)]){
  const a=simulate(true,[pcm],[500]);assert.equal(a.removed,0);
 }
});
test("Apple soundend fallback is explicit, strict, exact and cancelled by resumed sound or revised draft",async()=>{
 for(const [text,confidence,action,expected] of [["What time is it",.99,null,true],["What time is it",.98,null,false],["Set a timer",.99,null,false],["What time is it",.99,"sound",false],["What time is it",.99,"revision",false]]){
  let now=0,id=0,r;const timers=new Map(),heard=[],reports=[];
  const scope={setTimeout,clearTimeout};vm.createContext(scope);vm.runInContext(readFileSync("native-hearing.js","utf8"),scope);
  class SR{constructor(){r=this;}start(){this.onstart()}abort(){}}
  const h=scope.AlfredNativeHearing.create({SR,allowSystemRecognition:true,keepMicOpen:true,adaptiveEndpoint:true,realtimeEndpoint:true,ultraEndpoint:true,soundEndpoint:true,canReadOnlyCommit:t=>t==="What time is it",route:t=>t,respond:t=>{heard.push(t);return new Promise(()=>{})},onDebug:x=>reports.push(x),now:()=>now,delay:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},cancel:i=>timers.delete(i)});
  const partial=t=>r.onresult({results:[Object.assign([{transcript:t,confidence}],{isFinal:false})]});
  h.start();r.onspeechstart();partial(text);now=350;r.onsoundend();
  now=450;if(action==="sound")r.onsoundstart();if(action==="revision")partial(text+" in London");
  now=550;for(const [i,x] of [...timers])if(x.at<=now&&timers.delete(i))x.fn();await Promise.resolve();
  assert.equal(heard.length,expected?1:0,[text,confidence,action].join());
  if(expected)assert.equal(reports.find(x=>x.commitReason)?.endpointSource,"soundend");
  h.stop();
 }
});
test("exact greeting preparation avoids five unrelated KV reads but keeps facts and history",async()=>{
 const reads=[];const m={get:async k=>{reads.push(k);return k==="alfred-profile-v2"?{version:2,facts:["I prefer dark interfaces"]}:null}};
 const history=[{role:"assistant",content:"Earlier answer"}];
 const normal=await prepareTurn(m,"Hello",{clientHistory:history});const count=reads.length;reads.length=0;
 const brief=await prepareTurn(m,"Hello",{clientHistory:history,briefSocial:true});
 assert.equal(count-reads.length,5);assert.deepEqual(brief.profile,normal.profile);assert.deepEqual(brief.history,normal.history);
 assert.equal(brief.context.locationSetting,normal.context.locationSetting);
});
test("soundend and onset trim survive existing private diagnostic receipt",()=>{
 const e=cleanRuntimeEvent({kind:"turn",id:"v33",user:"test",assistant:"reply",voiceTiming:{firstScheduledMs:800,onsetTrimMs:420,endpointSource:"soundend"}},{client:true});
 assert.deepEqual(e.voiceTiming,{firstScheduledMs:800,onsetTrimMs:420,endpointSource:"soundend"});
});
