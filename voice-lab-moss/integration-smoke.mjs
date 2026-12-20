// Actual model -> authorized Worker bridge -> browser PCM decoder.
// The only test-only override is the transport to the ephemeral localhost container.
import assert from "node:assert/strict";
import {mossSpeech} from "../moss-speech.js";
import "../pocket-voice-core.js";
const token=process.env.ALFRED_LAB_TOKEN;
assert.ok(token?.length>=32);
const env={DIAGNOSTIC_KEY:"synthetic-key",ALFRED_MOSS_URL:"https://model.test",ALFRED_MOSS_TOKEN:token};
const model="http://127.0.0.1:7860";
const transport=(url,init)=>fetch(model+new URL(url).pathname,init);
const browserFetch=(path,init)=>mossSpeech(new Request("https://alfred.test"+path,{...init,headers:{...init.headers,Origin:"https://alfred.test"}}),env,{fetcher:transport});
const e=new globalThis.AlfredPocketVoice.MossEngine({fetcher:browserFetch,getHeaders:()=>({Authorization:"Bearer synthetic-key"})});
const started=Date.now();let health;
while(!health){
  try{health=await e.probe();}
  catch(error){if(Date.now()-started>180000)throw error;await new Promise(r=>setTimeout(r,2000));}
}
const phrases=[
  "Good afternoon, sir. Your system is ready.",
  "Everything is operational. Shall we proceed?",
  "Certainly, sir. I have checked the system, and I am ready for the next task."
];
const results=[];
for(const phrase of phrases){
  let samples=0,peak=0;
  const result=await e.generate(phrase,pcm=>{
    samples+=pcm.length;for(const v of pcm){assert.ok(Number.isFinite(v)&&Math.abs(v)<=1);peak=Math.max(peak,Math.abs(v));}
  },health.profile);
  assert.equal(result.ok,true);assert.ok(samples>=12000&&peak>.0001);assert.equal(result.profile,health.profile);
  const rtf=result.generatedMs/1000/result.audioSeconds;
  const metrics={first_audio_ms:Math.round(result.firstMs),audio_s:+result.audioSeconds.toFixed(2),rtf:+rtf.toFixed(3)};
  console.log(JSON.stringify(metrics));results.push(metrics);
}
const maxFirst=Math.max(...results.map(x=>x.first_audio_ms)),maxRtf=Math.max(...results.map(x=>x.rtf));
console.log(JSON.stringify({requests:results.length,max_first_audio_ms:maxFirst,max_rtf:maxRtf}));
if(maxFirst>2000||maxRtf>=1)throw Error("Dedicated model failed the real-time multi-phrase gate; do not activate.");
