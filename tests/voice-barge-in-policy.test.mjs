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
function setup({playing=false,focused=true}={}){
 const calls=[];
 Object.assign(context,{manualVoiceArmed:false,manualVoicePending:false,stopBarge:()=>calls.push("mic-off"),playbackGate:context.createPlaybackGate(),voiceFocusMode:focused,el:()=>({classList:{remove:()=>{}}}),active:true,session:1,turn:0,speaking:playing,processing:playing,holding:false,heldSpeech:"",latestSpeech:"An existing reply from Alfred.",lastPlaybackFrame:playing?990:-Infinity,lastTranscript:"",lastTranscriptAt:0,performance:{now:()=>1000},fastSpeechQueue:{running:playing,items:[]},transcriptionAbort:{abort:()=>calls.push("abort")},cancelClone:()=>{calls.push("cancel");context.speaking=false;context.fastSpeechQueue.running=false},notice:()=>{},submitVoiceTurn:(_id,read)=>{calls.push("submit");return read().then(s=>calls.push(s))},speak:s=>calls.push(s)});
 return calls;
}
test("browser handler blocks even verified speech during playback and acoustic tail",()=>{
 const calls=setup({playing:true});
 context.handleAlfredTranscript(1,"Alfred, make a note",true);
 context.handleAlfredTranscript(1,"Hold on Alfred",true);
 assert.deepEqual(calls,[]);
 context.speaking=false;context.fastSpeechQueue.running=false;context.processing=false;
 context.performance.now=()=>1100;
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 context.performance.now=()=>1799;
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 assert.deepEqual(calls,[]);
});
test("browser handler rejects unverified and stale session transcripts",()=>{
 const calls=setup();
 context.handleAlfredTranscript(1,"Alfred, read my notes",false);
 context.handleAlfredTranscript(0,"Alfred, read my notes",true);
 assert.deepEqual(calls,[]);
});
test("verified owner can submit an addressed request once playback tail is clear",async()=>{
 const calls=setup({playing:true});
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 context.speaking=false;context.fastSpeechQueue.running=false;context.processing=false;
 context.performance.now=()=>1100;
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 context.performance.now=()=>1800;
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 await Promise.resolve();
 assert.deepEqual(calls,["submit","Alfred, read my notes"]);
});
test("focus mode rejects music and unrelated speech; verified owner can explicitly change modes",async()=>{
 const calls=setup();
 context.handleAlfredTranscript(1,"Jingle bells",true);
 context.handleAlfredTranscript(1,"read my notes",true);
 context.handleAlfredTranscript(1,"Alfred, normal conversation",false);
 assert.equal(context.voiceFocusMode,true);
 assert.deepEqual(calls,[]);
 context.handleAlfredTranscript(1,"Alfred, read my notes",true);
 await Promise.resolve();
 assert.deepEqual(calls,["submit","Alfred, read my notes"]);
 context.handleAlfredTranscript(1,"Alfred, normal conversation",true);
 assert.equal(context.voiceFocusMode,false);
});

test("manual tap-to-speak accepts only one addressed request and closes mic before speaking",async()=>{
 const calls=setup();
 context.manualVoiceArmed=true;
 context.handleAlfredTranscript(1,"Jingle bells",false);
 context.handleAlfredTranscript(1,"Alfred, normal conversation",false);
 assert.deepEqual(calls,[]);
 context.handleAlfredTranscript(1,"Alfred, read my notes",false);
 context.handleAlfredTranscript(1,"Alfred, read my schedule",false);
 await Promise.resolve();
 assert.deepEqual(calls,["mic-off","submit","Alfred, read my notes"]);
 assert.equal(context.manualVoicePending,true);
 assert.equal(context.manualVoiceArmed,false);
});
