import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("existing Scribe provider and speaker guard retained without paid vocabulary",()=>{
 const live=read("realtime-transcription.js"),speaker=read("speaker-verification.js");
 assert.match(live,/scribe_v2_realtime/);
 assert.match(speaker,/scribe_v2/);
 assert.doesNotMatch(live+speaker,/keyterms/);
 assert.match(speaker,/if\(data.matched===false\)/);
 assert.match(speaker,/speakers.size!==1/);
});
test("interpretation uses context rather than rewriting raw words",()=>{
 const worker=read("worker.js"),html=read("index.html");
 assert.match(worker,/Spoken-input understanding/);
 assert.match(worker,/Do not turn uncertain speech into a tool action/);
 assert.match(worker,/Ask a brief clarification before any ambiguous operation/);
 assert.match(html,/respond:\(text,signal\)=>submitVoiceTurn\(id,async\(\)=>text,signal\)/);
 assert.match(html,/brain.respond\(heard,true/);
});
test("capture retains quiet onset and longer pauses",()=>{
 const s=readFileSync(new URL("../voice-capture.js",import.meta.url),"utf8");
 const detector=new Function(s+"\nreturn createUtteranceDetector;")()(16000);
 const frame=(v)=>new Float32Array(160).fill(v);
 for(let i=0;i<45;i++)detector.push(frame(0.002));
 for(let i=0;i<30;i++)detector.push(frame(0.06));
 for(let i=0;i<55;i++)assert.equal(detector.push(frame(0.002)),null);
 for(let i=0;i<25;i++)detector.push(frame(0.06));
 let result=null;
 for(let i=0;i<90&&!result;i++)result=detector.push(frame(0.002));
 assert.ok(result&&result.length>100);
});
