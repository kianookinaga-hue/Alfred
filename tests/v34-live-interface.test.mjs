import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import "../live-interface.js";
import "../pocket-voice-core.js";
const L=AlfredLiveInterface;
test("real PCM amplitude produces bars, silence and invalid input do not",()=>{
 assert.deepEqual([...L.waveform(new Float32Array(100),4)],[0,0,0,0]);
 assert.deepEqual([...L.waveform(Float32Array.of(-1,0,.25,0,NaN,0,0,0),4)],[1,.5,0,0]);
});
test("actual scheduled playback outranks processing, listening and standby",()=>{
 assert.equal(L.phase({playing:true,processing:true,listening:true}),"speaking");
 assert.equal(L.phase({processing:true,listening:true}),"processing");
 assert.equal(L.phase({listening:true}),"listening");
 assert.equal(L.phase({}),"standby");
});
test("transparent playback analyser connects to the existing destination, with fallback",()=>{
 const dest={},calls=[],analyser={connect:x=>calls.push(x),disconnect(){},getFloatTimeDomainData:a=>a.fill(.2)};
 const c={destination:dest,createAnalyser:()=>analyser};
 const tap=L.outputTap(c);assert.equal(tap.destination,analyser);assert.deepEqual(calls,[dest]);
 const pcm=new Float32Array(10);assert.equal(L.readAnalyser(tap.analyser,pcm),true);assert.ok(pcm.every(x=>Math.abs(x-.2)<1e-6));
 assert.equal(L.outputTap({destination:dest,createAnalyser(){throw Error("unsupported")}}).destination,dest);
});
test("original PCM player sends identical scheduled PCM to the optional output tap",()=>{
 const outputs=[],scheduled=[],dest={},tap={};
 const c={currentTime:0,destination:dest,createBuffer(_,n,r){const data=new Float32Array(n);return {duration:n/r,getChannelData:()=>data}},createBufferSource(){return {connect(d){outputs.push(d)},disconnect(){},start(at){scheduled.push({at,pcm:[...this.buffer.getChannelData(0)]})},stop(){}}}};
 const a=new AlfredPocketVoice.StreamPlayer(c,{lead:.015});const b=new AlfredPocketVoice.StreamPlayer(c,{lead:.015,audioDestination:tap});
 const pcm=Float32Array.from({length:100},(_,i)=>i/100);a.push(pcm);b.push(pcm);
 assert.deepEqual(outputs,[dest,tap]);assert.deepEqual(scheduled[0],scheduled[1]);a.cancel();b.cancel();
});
function rig(){
 let now=0,s={},labels=[],calls=[],pending=null;const parent={dataset:{}};
 const state={textContent:""},source={textContent:""},button={hidden:true,textContent:""};
 const canvas={parentElement:parent,offsetParent:{},getBoundingClientRect:()=>({width:300,height:150}),getContext:()=>({setTransform(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}})};
 const v=L.create({canvas,state,source,button,readState:()=>s,clock:()=>now,deviceScale:()=>1,visible:()=>true,raf:fn=>{pending=fn;return 1},caf:()=>{pending=null}});
 return {v,state,source,button,parent,at:n=>{now=n},set:x=>{s=x},calls};
}
test("native recognition with no PCM is honest; existing captured frame is copied and expires",()=>{
 const r=rig();r.set({native:true,listening:true});r.v.draw();
 assert.match(r.source.textContent,/unavailable/);assert.equal(r.button.hidden,false);
 const frame=new Float32Array(512).fill(.25);r.v.input(frame);frame.fill(0);r.v.draw();assert.match(r.source.textContent,/live signal/);
 r.at(251);r.v.draw();assert.match(r.source.textContent,/unavailable/);
 r.set({processing:true});r.v.draw();assert.equal(r.state.textContent,"PROCESSING");assert.equal(r.button.hidden,true);
 r.set({});r.v.draw();assert.equal(r.state.textContent,"STANDBY");r.v.dispose();
});
test("explicit native visual stream is never connected to speakers and cancels pending capture",async()=>{
 const r=rig();const connections=[];let stopped=0;const track={readyState:"live",stop(){stopped++},addEventListener(){}};
 const stream={getTracks:()=>[track]},analyser={disconnect(){},getFloatTimeDomainData:a=>a.fill(.2)};
 const context={state:"running",destination:{},createAnalyser:()=>analyser,createMediaStreamSource:()=>({connect:x=>connections.push(x),disconnect(){}})};
 assert.equal(await r.v.startNativeMeter({context,getStream:async()=>stream,valid:()=>true}),true);
 assert.deepEqual(connections,[analyser]);r.set({native:true,listening:true});r.v.draw();assert.match(r.source.textContent,/live signal/);
 r.v.pause();assert.equal(stopped,1);assert.equal(r.v.nativeMeterActive,false);
 let release;const result=r.v.startNativeMeter({context,getStream:()=>new Promise(x=>release=x),valid:()=>true});r.v.stopNativeMeter();release(stream);
 assert.equal(await result,false);assert.equal(stopped,2);r.v.dispose();
});
test("V34 retains every navigation and existing native/voice control identifier; no old fake pulse",()=>{
 const html=readFileSync("index.html","utf8");
 for(const page of ["alfred","memory","thoughts","activity","knowledge","tools","operations","archives","settings"])assert.match(html,new RegExp('data-page="'+page+'"'));
 for(const id of ["mic","voice-session-label","notice","native-controls","apple-speech-consent","apple-quiet-mic","apple-auto-audio","native-debug","hybrid-play","voice-settings","test-voice","module","dashboard","owner-lock","live-wave-canvas"])assert.match(html,new RegExp('id="'+id+'"'));
 assert.doesNotMatch(html,/waveform.*animation:pulse|i<55.*waveform/);
 assert.match(html,/liveInterface\?\.input\(frame\)/);assert.match(html,/liveInterface\.playbackDestination\(cloneContext\)/);
});

test("V34.1 displays the original portrait above the unchanged waveform in every audio state",()=>{
 const html=readFileSync("index.html","utf8"),css=readFileSync("live-interface.css","utf8");
 const photo=html.indexOf('class="live-portrait-photo" src="./IMG_5336.jpeg"');
 assert.ok(photo>html.indexOf('class="portrait" data-state="standby"')&&photo<html.indexOf('id="live-wave-canvas"'));
 assert.match(html,/alt="Alfred" width="800" height="802"/);
 assert.match(css,/\.portrait \.live-portrait-photo\{[^}]*object-fit:contain/);
 assert.match(html,/live-interface.css\?v=2/);
 assert.equal(createHash("sha256").update(readFileSync("IMG_5336.jpeg")).digest("hex"),"f81e0bbd299243ebcdef794194f2ab9aff231394374bb6919f549f56e5cd7eca");
});
