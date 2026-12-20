import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {recognizedSpeech} from "../transcript-text.mjs";
import {createLocalRecognizer} from "../auditory-recognizer.mjs";
import {createDuplexEngine} from "../duplex-engine.mjs";
import {createAuditoryCore} from "../auditory-core.mjs";
import {transcribeRecording} from "../recording-transcription.js";
const noise=["[BLANK_AUDIO]","[blank audio].","[NO_SPEECH]","[SILENCE] [MUSIC]","(inaudible)","<|nospeech|>","BLANK_AUDIO","[noise] [applause]","...", "   "];
const valid=["Yes.","No","Alfred, stop.","I heard the music.","The file is named blank_audio.wav","[battery] is at 80%","2026","What's the weather?"];
test("known non-speech markers disappear while real short, numeric and technical speech remains",()=>{
 for(const value of noise)assert.equal(recognizedSpeech(value),"",value);
 for(const value of valid)assert.equal(recognizedSpeech(value),value,value);
 assert.equal(recognizedSpeech("[BLANK_AUDIO] Please read my notes. [noise]"),"Please read my notes.");
 assert.equal(recognizedSpeech("I can hear [noise] you."),"I can hear you.");
 assert.equal(recognizedSpeech(null),"");
 console.log("synthetic non-speech fixtures:",noise.length,"ignored;",valid.length,"valid unchanged");
});
test("local recognizer returns empty for Whisper placeholder, then recognizes the next utterance",async()=>{
 const answers=["[BLANK_AUDIO]","Hi, Alfred."];
 const worker={postMessage(message){queueMicrotask(()=>this.onmessage({data:message.type==="load"?{type:"ready"}:{type:"result",text:answers.shift()}}))},terminate(){}};
 const recognizer=createLocalRecognizer({makeWorker:()=>worker});
 try{
  assert.equal(await recognizer.recognize(new Float32Array(160)),"");
  assert.equal(await recognizer.recognize(new Float32Array(160)),"Hi, Alfred.");
 }finally{recognizer.close();}
});
test("a blank audio result never reaches conversation, interrupts active speech or becomes a partial",async()=>{
 const routed=[],responses=[],signals=[],partials=[];let interrupts=0,ignored=0;
 const engine=createDuplexEngine({verify:async()=>({matched:true}),recognize:async text=>text,route:(text,meta)=>{routed.push([text,meta.ownerVerified]);return text;},respond:(text,signal)=>{responses.push(text);signals.push(signal);},interrupt:()=>interrupts++,onPartial:text=>partials.push(text),onNoSpeech:()=>ignored++});
 engine.start();
 assert.equal(await engine.submit("Tell me a story"),true);
 for(const value of noise){engine.partial(value);assert.equal(await engine.submit(value),false);}
 assert.equal(signals[0].aborted,false);assert.equal(interrupts,1);assert.equal(ignored,noise.length);
 assert.deepEqual(partials,[]);assert.deepEqual(responses,["Tell me a story"]);
 assert.equal(await engine.submit("[BLANK_AUDIO] Actually, stop."),true);
 assert.deepEqual(routed,[["Tell me a story",true],["Actually, stop.",true]]);
 assert.equal(signals[0].aborted,true);
 assert.deepEqual(responses,["Tell me a story","Actually, stop."]);engine.stop();
});
test("alternate local auditory intake drops blank text and keeps the following speech",async()=>{
 const values=["[BLANK_AUDIO]","Hello."],out=[];
 const core=createAuditoryCore({recognizer:{recognize:async()=>values.shift()},verify:async()=>true,onFinal:t=>out.push(t)});
 core.start();core.submit(new Float32Array(16));await new Promise(r=>setImmediate(r));assert.deepEqual(out,[]);
 core.submit(new Float32Array(16));await new Promise(r=>setImmediate(r));assert.deepEqual(out,["Hello."]);core.stop();
});
test("optional recording transcription never passes blank placeholder to callers",async()=>{
 const audio=new Uint8Array(44);audio.set(new TextEncoder().encode("RIFF"),0);audio.set(new TextEncoder().encode("WAVE"),8);
 const original=globalThis.fetch;globalThis.fetch=async()=>Response.json({candidates:[{content:{parts:[{text:"[BLANK_AUDIO]"}]}}]});
 try{const r=await transcribeRecording(new Request("https://test.invalid",{method:"POST",body:audio}),{GEMINI_API_KEY:"test"});assert.equal(r.status,200);assert.equal((await r.json()).text,"");}finally{globalThis.fetch=original;}
});
test("live app loads filtered local hearing modules and remains listening on no speech",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const assets=await readFile(new URL("../.assetsignore",import.meta.url),"utf8");
 assert.match(html,/import\("\.\/duplex-engine\.mjs\?v=3"\)/);
 assert.match(html,/import\("\.\/auditory-recognizer\.mjs\?v=2"\)/);
 assert.match(html,/onNoSpeech:\(\)=>\{if\(!processing&&!speaking&&!fastSpeechQueue\.running&&!holding\)notice\("No clear speech\. Listening…"/);
 assert.match(assets,/!\/transcript-text\.mjs/);
});
