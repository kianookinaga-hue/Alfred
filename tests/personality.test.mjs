import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {ALFRED_PERSONA,selectTone,personalityTurn,shouldOfferSocialFollowup} from "../personality.js";
import {eligibleVoiceHistory,decideVoiceFollowup} from "../voice-initiative.js";
const user=content=>({role:"user",content}),assistant=content=>({role:"assistant",content});
const cases=[
 ["No, I meant the other application.","repair"],["You misheard me.","repair"],
 ["Alfred, he's not working.","repair"],["That didn't work.","repair"],["It's still too slow.","repair"],
 ["Stop guessing!","repair"],["I feel lonely.","support"],["I'm having a rough day.","support"],
 ["Today was hard.","support"],["I got the job!","celebrate"],["It finally works.","celebrate"],
 ["I fixed it.","celebrate"],["Alfred, please build the next module.","operations"],
 ["Could you verify that?","operations"],["Explain the difference.","explain"],["How does that work?","explain"],
 ["Tell me a joke!","banter"],["That was funny.","banter"],["Thank you.","closure"],
 ["Give me some space.","closure"],["Good night.","closure"],["What do you think about my idea?","neutral"],
 ["Imagine I'm lonely in a story.","neutral"],['"I feel lonely" is the title of my essay.',"neutral"],
 ["I fixed it but it failed.","neutral"],["I'm not lonely.","neutral"],["Write a story about a bad day.","neutral"]
];
test("27 explicit and adversarial utterances route to the expected advisory tone",()=>{
 assert.equal(cases.length,27);
 for(const [message,mode] of cases)assert.equal(selectTone(message),mode,message);
 assert.equal(selectTone("x".repeat(5000)),"neutral");
 assert.equal(selectTone(null),"neutral");
});
test("single original profile keeps truth, privacy, human oversight, and user autonomy",()=>{
 assert.match(ALFRED_PERSONA,/never claim human identity, consciousness, sapience/);
 assert.match(ALFRED_PERSONA,/Never say an intention, a queued request or a model guess is a completed action/);
 assert.match(ALFRED_PERSONA,/Do not encourage following people/);
 assert.match(ALFRED_PERSONA,/Never call them Bruce/);
 assert.match(ALFRED_PERSONA,/Don't constantly ask follow-up questions/);
});
test("tone instructions contain no user text or private information; no invented mood or permission",()=>{
 const history=[assistant("Certainly, sir. private-code-123"),assistant("Of course, I have a private detail.")];
 const guide=personalityTurn("I feel lonely. Private record xyz",history,{spoken:true});
 assert.match(guide,/acknowledge it gently first/);
 assert.match(guide,/Avoid sir on this turn/);
 assert.match(guide,/Recent replies opened formulaically/);
 assert.match(guide,/Spoken delivery/);
 assert.doesNotMatch(guide,/private-code-123|Private record xyz|private detail/);
});
test("honorific preferences respect latest explicit statement without inventing a persistent setting",()=>{
 assert.match(personalityTurn("I did it.",[user("Don't call me sir."),assistant("Understood.")]),/Don't use sir/);
 assert.match(personalityTurn("Call me sir.",[user("Don't call me sir.")]),/Sir is welcome occasionally/);
 assert.match(personalityTurn("Deploy that.",[assistant("Done, sir.")]),/Avoid sir/);
 assert.match(personalityTurn("Tell me a joke.",[user('The fictional character said "don\'t call me sir"')]),/A form of address is optional/);
 assert.match(personalityTurn("How does this work?"),/necessary detail/);
});
test("optional social follow-up does not call a model after closure, repair, distress or an existing question",async()=>{
 let calls=0;const infer=async()=>{calls++;return {response:'{"speak":true,"text":"Would you like to continue?"}'}};
 for(const [m,r] of [["Thanks.","My pleasure."],["Not now.","Understood."],["I feel lonely.","That sounds difficult."],["You misunderstood.","Understood."],["I have an idea.","What is it?"]]){
  const h=[user(m),assistant(r)];assert.equal(shouldOfferSocialFollowup(h),false);
  assert.equal(eligibleVoiceHistory(h),null);
  assert.equal(await decideVoiceFollowup({},h,infer),null);
 }
 assert.equal(calls,0);
 const h=[user("I have an idea for our project."),assistant("That sounds promising.")];
 assert.equal(shouldOfferSocialFollowup(h),true);
 assert.equal(await decideVoiceFollowup({},h,infer),"Would you like to continue?");
 assert.equal(calls,1);
});
test("fast voice acknowledgements stay exact and avoid repeated sir or greeting when needed",async()=>{
 const src=await readFile(new URL("../signature.js",import.meta.url),"utf8");
 const sandbox={atob};vm.runInNewContext(src,sandbox);
 const sig=sandbox.AlfredSignature;
 assert.equal(sig.intent("thank you"),"thanks");assert.equal(sig.fastTurn("thanks"),true);
 assert.equal(sig.intent("thanks, remind me to call"),null);
 assert.equal(sig.replyFor("thanks",[]),sig.lines.thanks);
 assert.equal(sig.replyFor("thanks",[assistant("Certainly, sir.")]),"My pleasure.");
 assert.equal(sig.replyFor("thanks",[assistant("My pleasure."),assistant(sig.lines.thanks)]),"You're welcome.");
 assert.equal(sig.replyFor("here",[user("Don't call me sir.")]),"I'm here.");
 assert.equal(sig.replyFor("here",[]),sig.lines.here);
 assert.equal(sig.replyFor("nonexistent",[]),null);
 // Synthetic zero PCM tests exact cache identity only, not a live voice model.
 sandbox.AlfredSamples={thanks:Buffer.alloc(9600).toString("base64")};
 assert.equal(sig.prepared(sig.lines.thanks,false).length,4800);
 assert.equal(sig.prepared("My pleasure.",false),null);
 assert.equal(sig.prepared(sig.lines.thanks,true),null);
});

// Actual request routing with mocked inference, matching the existing release tests.
let src=await readFile(new URL("../worker.js",import.meta.url),"utf8");
src=src.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
src=src.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(src).toString("base64"));
function fixture(){
 const prompts=[],values=new Map();const e={DIAGNOSTIC_KEY:"local-only",
 MEMORY:{get:async key=>values.get(key)??null,put:async(key,value)=>values.set(key,JSON.parse(value))},
 AI:{run:async(model,opts)=>{prompts.push(opts);return opts.stream?new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"One step at a time."}\n\ndata: [DONE]\n\n'));c.close();}}):{response:"One step at a time."};}}};
 return {e,prompts,values};
}
const req=(path,body)=>new Request("https://test.invalid"+path,{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-only","Content-Type":"application/json"},body:JSON.stringify(body)});
test("real legacy chat, stream, replica text and replica voice share the context-aware personality without extra inference",async()=>{
 for(const [path,body,spoken] of [
 ["/api/chat",{message:"I feel lonely."},false],
 ["/api/chat-stream",{message:"I feel lonely."},true],
 ["/api/alfred",{message:"I feel lonely."},false],
 ["/api/alfred",{message:"I feel lonely.",stream:true},true]
 ]){
 const {e,prompts,values}=fixture();values.set("alfred-unified-history",[assistant("Certainly, sir.")]);
 const r=await worker.fetch(req(path,body),e);
 assert.equal(r.status,200,path);assert.match(await r.text(),/One step at a time/);
 assert.equal(prompts.length,1,path);
 const system=prompts[0].messages[0].content;
 assert.match(system,/discreet, capable British personal assistant/);
 assert.match(system,/acknowledge it gently first/);
 assert.match(system,/Avoid sir on this turn/);
 assert.match(system,spoken?/Spoken delivery/:/Text delivery/);
 assert.match(system,/Never say an intention, a queued request or a model guess is a completed action/);
 assert.equal(prompts[0].messages.at(-1).content,body.message);
 }
});
test("live audio token shares persona but preserves configured speech voice and transcript setup",async()=>{
 const {e}=fixture();e.GEMINI_API_KEY="synthetic-key";
 const original=globalThis.fetch;let setup;
 globalThis.fetch=async (url,opts)=>{assert.match(String(url),/auth_tokens$/);setup=JSON.parse(opts.body).bidiGenerateContentSetup;return Response.json({name:"synthetic-token"});};
 try{
  const r=await worker.fetch(req("/api/live-token",{}),e);
  assert.equal(r.status,200);
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,"Charon");
  assert.deepEqual(setup.inputAudioTranscription,{});
  assert.deepEqual(setup.outputAudioTranscription,{});
  assert.match(setup.systemInstruction.parts[0].text,/discreet, capable British personal assistant/);
  assert.match(setup.systemInstruction.parts[0].text,/adapt to the latest utterance/);
 }finally{globalThis.fetch=original;}
});
