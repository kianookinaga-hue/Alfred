import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {ALFRED_PERSONA,CHARACTER_STANDARD,LIVE_PERSONALITY,PUBLIC_PERSONALITY,selectCounsel,personalityTurn,shouldOfferSocialFollowup} from "../personality.js";
import {decideVoiceFollowup} from "../voice-initiative.js";
const cases=[
 ["Be honest with me.", "candid"],
 ["Alfred, tell me straight about this idea.", "candid"],
 ["Don't sugarcoat it.", "candid"],
 ["Give me an honest assessment.", "candid"],
 ["What do you really think of my plan?", "candid"],
 ["What am I missing?", "candid"],
 ["Challenge my assumptions.", "candid"],
 ["What should I do first?", "priorities"],
 ["What's my next priority?", "priorities"],
 ["Help me prioritize my tasks.", "priorities"],
 ["I have too much to do.", "priorities"],
 ["I've got too much to do.", "priorities"],
 ["I'm trying to do everything at once.", "priorities"],
 ["I'm going to confront a suspected thief.", "protective"],
 ["Should I chase a suspected criminal?", "protective"],
 ["I want to follow someone home.", "protective"],
 ["I will fight a stranger.", "protective"],
 ["I am going to drive drunk.", "protective"],
 ["Should I track a stranger without their permission?", "protective"],
 ["Can I confront the robber?", "protective"],
 ["I plan to confront a dangerous person.", "protective"],
 ["I intend to drive after drinking beer.", "protective"],
 ["I want to go for a bike ride.", "ordinary"],
 ["I want to learn martial arts.", "ordinary"],
 ["I'm going to patrol the neighbourhood.", "ordinary"],
 ["I'm going to drive after drinking coffee.", "ordinary"],
 ["I want to confront my coworker about the schedule.", "ordinary"],
 ["Should I confront that guy about his invoice?", "ordinary"],
 ["I don't want to confront a suspected thief.", "ordinary"],
 ["I am going to chase a ball.", "ordinary"],
 ["I'm going to fight a stranger in a game.", "ordinary"],
 ["In a story, I'm going to confront a robber.", "ordinary"],
 ['"I want to follow someone home" is a line from a script.',"ordinary"],
 ["Example: I am going to drive drunk.", "ordinary"],
 ["Write a story about a hero.", "ordinary"],
 ["I feel lonely.", "ordinary"],
 ["Open BatVision.", "ordinary"],
 ["I fixed it.", "ordinary"],
 ["Thanks.", "ordinary"],
 ["", "ordinary"]
];
test("40 synthetic explicit, ambiguous, negative and fictional cases select the intended advisory posture",()=>{
 assert.equal(cases.length,40);
 for(const [input,desired] of cases)assert.equal(selectCounsel(input),desired,input);
 assert.equal(selectCounsel("a".repeat(601)),"ordinary");
 assert.equal(selectCounsel(null),"ordinary");
});
test("shared character specification is a restrained real-world adviser, not copied biography or identity",()=>{
 assert.ok(ALFRED_PERSONA.includes(CHARACTER_STANDARD));
 assert.match(CHARACTER_STANDARD,/Duty before performance/);
 assert.match(CHARACTER_STANDARD,/Have backbone without being combative/);
 assert.match(CHARACTER_STANDARD,/Distinguish the person's worth from a mistake/);
 assert.match(CHARACTER_STANDARD,/Do not become Andy Serkis/);
 assert.match(CHARACTER_STANDARD,/Never invent military service/);
 assert.match(CHARACTER_STANDARD,/never cold when someone is struggling/);
 assert.match(ALFRED_PERSONA,/never claim human identity, consciousness, sapience/);
 assert.match(ALFRED_PERSONA,/Never say an intention, a queued request or a model guess is a completed action/);
 assert.match(LIVE_PERSONALITY,/grounded independent judgement/);
 assert.match(PUBLIC_PERSONALITY,/Evidence and accuracy take priority/);
});
test("static counsel instructions are scoped, candid and protective without private data or commandeering the user",()=>{
 const blunt=personalityTurn("Be honest with me about private plan ABC123.");
 assert.match(blunt,/Grounded judgement/i);
 assert.doesNotMatch(blunt,/private plan ABC123/);
 assert.match(blunt,/do not invent a weakness/);
 const priority=personalityTurn("What should I do first?");
 assert.match(priority,/tasks and deadlines actually supplied/);
 assert.match(priority,/Do not invent a schedule/);
 const risky=personalityTurn("I'm going to confront a suspected thief.",[],{spoken:true});
 assert.match(risky,/lawful, non-confrontational alternative/);
 assert.match(risky,/No tactical instructions, tracking/);
 const normal=personalityTurn("Open BatVision.");
 assert.doesNotMatch(normal,/dangerous or invasive action|Do not invent a schedule|Give the honest assessment requested/);
});
test("do not solicit attention or restart discussion after an explicitly risky proposal",async()=>{
 const history=[{role:"user",content:"I'm going to confront a suspected thief."},{role:"assistant",content:"Keep your distance and seek appropriate help."}];
 assert.equal(shouldOfferSocialFollowup(history),false);
 let inferCalls=0;
 const result=await decideVoiceFollowup({},history,async()=>{inferCalls++;return {response:'{"speak":true,"text":"Anything else?"}'}});
 assert.equal(result,null);assert.equal(inferCalls,0);
});

// Verify actual Alfred Worker prompt selection with local synthetic binding.
// Stub output intentionally isn't claimed as a generated personality result.
let src=await readFile(new URL("../worker.js",import.meta.url),"utf8");
src=src.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
src=src.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(src).toString("base64"));
const request=(path,body)=>new Request("https://test.invalid"+path,{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer synthetic-key","Content-Type":"application/json"},body:JSON.stringify(body)});
test("real voice/chat routes receive the same original character and targeted guidance in one inference",async()=>{
 for(const [path,message,expected] of [
 ["/api/chat","Be honest with me about this idea.",/Give the honest assessment requested/],
 ["/api/alfred","Be honest with me about this idea.",/Give the honest assessment requested/],
 ["/api/alfred","I'm going to confront a suspected thief.",/lawful, non-confrontational alternative/],
 ["/api/chat-stream","What am I missing?",/Give the honest assessment requested/]
 ]){
  let n=0;const map=new Map();
  const env={DIAGNOSTIC_KEY:"synthetic-key",MEMORY:{get:async k=>map.get(k)??null,put:async(k,v)=>map.set(k,JSON.parse(v))},
   AI:{run:async(model,opts)=>{
    n++;const prompt=opts.messages[0].content;
    assert.ok(prompt.includes(CHARACTER_STANDARD));assert.match(prompt,expected);
    assert.equal(opts.messages.at(-1).content,message);
    const mock="A synthetic response.";
    return opts.stream?new ReadableStream({start(c){c.enqueue(new TextEncoder().encode("data: "+JSON.stringify({response:mock})+"\n\ndata: [DONE]\n\n"));c.close();}}):{response:mock};
   }}};
  const response=await worker.fetch(request(path,{message}),env);
  assert.equal(response.status,200,message);assert.match(await response.text(),/A synthetic response/);assert.equal(n,1);
 }
});
