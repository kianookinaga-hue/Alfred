import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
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
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){
 const calls=[];
 Object.assign(context,{brain:{quietForReturn(){},clearQuietForReturn(){}},conversationAttention:context.createConversationAttention(),voiceInitiative:null,voiceFocusMode:false,el:()=>({classList:{remove:()=>{}}}),active:true,session:1,turn:0,speaking:true,processing:true,holding:false,heldSpeech:"",latestSpeech:"An existing reply from Alfred.",lastPlaybackFrame:990,lastTranscript:"",lastTranscriptAt:0,performance:{now:()=>1000},fastSpeechQueue:{running:true,items:[{text:"An existing reply from Alfred."}]},pocketUtterances:[],currentVoiceProvider:()=>"elevenlabs",transcriptionAbort:{abort:()=>calls.push("abort")},cancelClone:()=>{calls.push("cancel");context.speaking=false;context.fastSpeechQueue.running=false;context.pocketUtterances.length=0},notice:()=>{},submitVoiceTurn:(_id,read)=>{calls.push("submit");return read().then(s=>calls.push(s))},speak:s=>calls.push(s)});
 return {calls,deliver(text,id=1,ownerVerified=true){
  if(id!==context.session)return;
  const accepted=context.handleAlfredTranscript(id,text,ownerVerified);
  if(typeof accepted==="string"&&accepted.trim()){
   context.interruptVoiceTurn();
   return context.submitVoiceTurn(id,async()=>accepted);
  }
 }};
}
test("browser handler cancels old turn before submitting an interruption",async()=>{
 const {calls,deliver}=setup();
 await deliver("Wait, make a note: charge the Batphone");
 await tick();
 assert.deepEqual(calls,["abort","cancel","submit","Wait, make a note: charge the Batphone"]);
 assert.equal(context.turn,1);
});
test("browser handler ignores echoed speech and stale session audio",async()=>{
 const {calls,deliver}=setup();
 await deliver("An existing reply from Alfred.");
 await deliver("Alfred, read my notes",0);
 assert.deepEqual(calls,[]);
});
test("browser handler pauses then resumes saved speech",async()=>{
 const {calls,deliver}=setup();
 await deliver("Hold on Alfred");
 assert.equal(context.holding,true);
 await deliver("Continue Alfred");
 assert.equal(context.holding,false);
 assert.deepEqual(calls,["abort","cancel","An existing reply from Alfred."]);
});

test("focus mode rejects unrelated speech and preserves directed requests",async()=>{
 const {calls,deliver}=setup();
 await deliver("Alfred, focus mode");
 assert.equal(context.voiceFocusMode,true);
 assert.deepEqual(calls,["abort","cancel"]);
 calls.length=0;
 await deliver("read my notes");
 assert.deepEqual(calls,[]);
 await deliver("Alfred, read my notes");
 await tick();
 assert.deepEqual(calls,["submit","Alfred, read my notes"]);
 await deliver("Alfred, normal conversation");
 assert.equal(context.voiceFocusMode,false);
});


test("echoed pause instructions never interrupt playback",async()=>{
 const {calls,deliver}=setup();
 context.latestSpeech="You can say hold on Alfred to pause.";
 await deliver("hold on Alfred");
 assert.deepEqual(calls,[]);
});
test("background speech cannot restart a response while the model is thinking",async()=>{
 const {calls,deliver}=setup();
 context.speaking=false;context.fastSpeechQueue.running=false;context.lastPlaybackFrame=-Infinity;
 await deliver("someone is talking",1,false);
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


test("original Pocket Voice queue is included in echo rejection",async()=>{
 const {calls,deliver}=setup();
 context.currentVoiceProvider=()=>"local";
 context.fastSpeechQueue={running:false,items:[]};
 context.latestSpeech="The second part of my reply.";
 context.pocketUtterances=[{text:"You can say hold on Alfred to pause."},{text:context.latestSpeech}];
 await deliver("hold on Alfred");
 assert.equal(context.holding,false);
 assert.deepEqual(calls,[]);
});

test("original Pocket Voice pauses and resumes queued text without switching provider",async()=>{
 const {calls,deliver}=setup();
 context.currentVoiceProvider=()=>"local";
 context.fastSpeechQueue={running:false,items:[]};
 context.pocketUtterances=[{text:"The first part."},{text:"And the rest."}];
 await deliver("Hold on Alfred");
 assert.equal(context.holding,true);
 assert.equal(context.heldSpeech,"The first part. And the rest.");
 await deliver("Continue Alfred");
 assert.equal(context.holding,false);
 assert.deepEqual(calls,["abort","cancel","The first part. And the rest."]);
});

