import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {realtimeEndpoint} from "../realtime-transcription.js";
test("live recognition preserves verbatim speech and uses project vocabulary",()=>{
 const p=new URL(realtimeEndpoint()).searchParams;
 assert.equal(p.get("no_verbatim"),"false");
 assert.equal(p.get("model_id"),"scribe_v2_realtime");
 assert.equal(p.get("vad_silence_threshold_secs"),"0.9");
 assert.deepEqual(p.getAll("keyterms"),["Alfred","Batcomputer","BatVision","Honolulu Project"]);
});
test("verified owner transcription preserves words and speaker protection",()=>{
 const s=readFileSync(new URL("../speaker-verification.js",import.meta.url),"utf8");
 assert.match(s,/form.append\("no_verbatim","false"\)/);
 assert.match(s,/form.append\("keyterms",term\)/);
 assert.match(s,/if\(data.matched===false\)/);
 assert.match(s,/speakers.size!==1/);
 assert.match(s,/text:result.text.trim\(\)/);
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
