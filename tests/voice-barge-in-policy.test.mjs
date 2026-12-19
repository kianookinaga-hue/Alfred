import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {createDuplexEngine} from "../duplex-engine.mjs";
const context=vm.createContext({});
vm.runInContext(await readFile(new URL("../voice-capture.js",import.meta.url),"utf8"),context);
const cases=[
  [
    "Alfred, read my notes",
    {
      "protectedPlayback": true
    },
    "submit",
    "Alfred, read my notes"
  ],
  [
    "wait, make a note: charge the Batphone",
    {
      "protectedPlayback": true
    },
    "submit",
    "make a note: charge the Batphone"
  ],
  [
    "Actually, tell me the time",
    {
      "protectedPlayback": true
    },
    "submit",
    "tell me the time"
  ],
  [
    "yes",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "someone is talking",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "Alfred, read my notes",
    {
      "protectedPlayback": true,
      "spoken": [
        "You can say Alfred, read my notes to retrieve them."
      ]
    },
    "ignore"
  ],
  [
    "hold on Alfred",
    {
      "protectedPlayback": true
    },
    "pause"
  ],
  [
    "continue Alfred",
    {
      "holding": true
    },
    "resume"
  ],
  [
    "Alfred, read my notes",
    {
      "holding": true
    },
    "submit",
    "Alfred, read my notes"
  ],
  [
    "read my notes",
    {
      "holding": true
    },
    "ignore"
  ],
  [
    "read my notes",
    {},
    "submit",
    "read my notes"
  ],
  [
    "Alfred, okay",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "",
    {
      "protectedPlayback": true
    },
    "ignore"
  ],
  [
    "123",
    {},
    "submit",
    "123"
  ]
];
for(const [input,options,action,expectedText] of cases)test("barge-in: "+JSON.stringify(input)+" "+JSON.stringify(options),()=>{const actual=context.classifyAlfredTurn(input,options);assert.equal(actual.action,action);if(expectedText!==undefined)assert.equal(actual.text,expectedText);});

const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
const begin=html.indexOf("function handleAlfredTranscript(id,text) {");
const end=html.indexOf("async function submitVoiceTurn",begin);
assert.ok(begin>=0&&end>begin);
vm.runInContext(html.slice(begin,end),context);
let duplex;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){
 const calls=[];
 Object.assign(context,{conversationAttention:context.createConversationAttention(),voiceInitiative:null,voiceFocusMode:false,el:()=>({classList:{remove:()=>{}}}),active:true,session:1,turn:0,speaking:true,processing:true,holding:false,heldSpeech:"",latestSpeech:"An existing reply from Alfred.",lastPlaybackFrame:990,lastTranscript:"",lastTranscriptAt:0,performance:{now:()=>1000},fastSpeechQueue:{running:true,items:[{text:"An existing reply from Alfred."}]},transcriptionAbort:{abort:()=>calls.push("abort")},cancelClone:()=>{calls.push("cancel");context.speaking=false;context.fastSpeechQueue.running=false},notice:()=>{},submitVoiceTurn:(_id,read)=>{calls.push("submit");return read().then(s=>calls.push(s))},speak:s=>calls.push(s)});
 duplex?.stop();
 duplex=createDuplexEngine({verify:async()=>true,recognize:async x=>x,
  route:(text,metadata)=>context.handleAlfredTranscript(1,text,metadata.ownerVerified),
  interrupt:()=>context.interruptVoiceTurn(),
  respond:(text,signal)=>context.submitVoiceTurn(1,async()=>text,signal)});
 duplex.start();
 return calls;
}
function deliver(id,text){if(id===context.session)return duplex.acceptTranscript(text);}
test("browser handler cancels old turn before submitting an interruption",async()=>{
 const calls=setup();
 deliver(1,"Wait, make a note: charge the Batphone");
 await tick();
 assert.deepEqual(calls,["abort","cancel","submit","make a note: charge the Batphone"]);
 assert.equal(context.turn,1);
});
test("browser handler ignores echoed speech and stale session transcripts",()=>{
 const calls=setup();
 deliver(1,"An existing reply from Alfred.");
 deliver(0,"Alfred, read my notes");
 assert.deepEqual(calls,[]);
});
test("browser handler pauses then resumes saved speech",()=>{
 const calls=setup();
 deliver(1,"Hold on Alfred");
 assert.equal(context.holding,true);
 deliver(1,"Continue Alfred");
 assert.equal(context.holding,false);
 assert.deepEqual(calls,["abort","cancel","An existing reply from Alfred."]);
});

test("focus mode rejects unrelated speech and preserves directed requests",async()=>{
 const calls=setup();
 deliver(1,"Alfred, focus mode");
 assert.equal(context.voiceFocusMode,true);
 assert.deepEqual(calls,["abort","cancel"]);
 calls.length=0;
 deliver(1,"read my notes");
 assert.deepEqual(calls,[]);
 deliver(1,"Alfred, read my notes");
 await tick();
 assert.deepEqual(calls,["submit","Alfred, read my notes"]);
 deliver(1,"Alfred, normal conversation");
 assert.equal(context.voiceFocusMode,false);
});


test("unverified echoed pause instructions never interrupt playback",()=>{
 const calls=setup();
 context.latestSpeech="You can say hold on Alfred to pause.";
 deliver(1,"hold on Alfred");
 assert.deepEqual(calls,[]);
});
test("background speech cannot restart a response while the model is thinking",()=>{
 const calls=setup();
 context.speaking=false;context.fastSpeechQueue.running=false;context.lastPlaybackFrame=-Infinity;
 deliver(1,"someone is talking");
 assert.deepEqual(calls,[]);
});
test("late exact echoes are rejected but a natural follow-up remains allowed",()=>{
 const options={recentPlayback:true,spoken:["An existing reply from Alfred."]};
 assert.equal(context.classifyAlfredTurn("An existing reply from Alfred.",options).action,"ignore");
 assert.equal(context.classifyAlfredTurn("What about tomorrow?",options).action,"submit");
});

test("quiet requests pause voice initiative and plain permission resumes listening",()=>{
 assert.equal(context.classifyAlfredTurn("be quiet",{protectedPlayback:true,ownerVerified:true}).action,"pause");
 assert.equal(context.classifyAlfredTurn("you can speak now",{holding:true,ownerVerified:true}).action,"resume");
});
