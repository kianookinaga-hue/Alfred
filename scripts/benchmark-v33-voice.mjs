// Controlled PCM and producer clocks, never real inference or device playback.
import vm from "node:vm";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const baseline=process.argv[2];if(!baseline)throw Error("Usage: node scripts/benchmark-v33-voice.mjs /path/to/V32/source");
function run(dir,trim){
 const ctx={setTimeout,clearTimeout,performance};vm.createContext(ctx);vm.runInContext(readFileSync(dir+"/pocket-voice-core.js","utf8"),ctx);
 let time=0,first,voiced,removed=0;
 const c={currentTime:0,destination:{},createBuffer(_,n,rate){const data=new Float32Array(n);return {duration:n/rate,getChannelData:()=>data}},createBufferSource(){return {connect(){},disconnect(){},start(){},stop(){}}}};
 const p=new ctx.AlfredPocketVoice.StreamPlayer(c,{stable:true,adaptiveStart:true,responsiveStart:true,trimOnset:trim,lead:.015,clock:()=>time,onFirst:at=>first=at,onVoiced:(_,at)=>voiced=at,onTrim:ms=>removed+=ms});
 const pcm=new Float32Array(24000);pcm.fill(.0007,0,12000);pcm.fill(.1,12000);
 for(let i=0;i<5;i++){time=200+i*40;c.currentTime=time/1000;p.push(pcm.slice(i*4800,(i+1)*4800));}
 p.endPhrase();const res={firstScheduledMs:Math.round(first*1000),firstVoicedEstimateMs:Math.round(voiced*1000),onsetTrimMs:removed,underruns:p.underruns};p.cancel();return res;
}
const v32=run(baseline,false),v33=run(".",true);assert.equal(v33.underruns,0);assert.ok(v33.firstVoicedEstimateMs<v32.firstVoicedEstimateMs);
console.log(JSON.stringify({scope:"Controlled fixture: 500 ms near-silent PCM prefix, 200 ms initial generation and 40 ms per 200 ms audio chunk. Not measured device latency.",v32,v33},null,2));
