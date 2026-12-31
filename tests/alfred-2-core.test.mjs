import test from "node:test";
import assert from "node:assert/strict";
import {volunteeredFact,readProfile,profileCommand,prepareTurn,makeConversationOptions,finishTurn,conversationStream,currentContext} from "../alfred-core.mjs";
import {deviceAction} from "../device-actions.mjs";
import {runAlfredConversation} from "../brain.js";
import "../speech-queue.js";
const memory=initial=>{const data=new Map(Object.entries(initial||{}));return {data,async get(key){return data.get(key)??null},async put(key,value){data.set(key,JSON.parse(value))}}};
const encoder=new TextEncoder();
const stream=parts=>new ReadableStream({start(c){for(const p of parts)c.enqueue(encoder.encode(p));c.close();}});
test("shared memory migrates existing and client facts without overwriting history",async()=>{
 const m=memory({"alfred-unified-facts":["Existing preference"],"alfred-conversations":[{role:"user",content:"Legacy message"}]});
 const turn=await prepareTurn(m,"Hello",{clientFacts:[{content:"Client preference"}]});
 assert.deepEqual(turn.profile.facts,["Existing preference","Client preference"]);
 assert.equal(turn.history[0].content,"Legacy message");
 await finishTurn(m,"Hello","Hello.",turn);
 assert.deepEqual((await readProfile(m)).facts,["Existing preference","Client preference"]);
 assert.equal(m.data.get("alfred-unified-history")[0].content,"Legacy message");
 assert.equal(m.data.get("alfred-conversations")[0].content,"Legacy message");
});
test("explicit memory receipts and confirmed clear do not re-import stale phone facts",async()=>{
 const m=memory({"alfred-unified-facts":["Old"]});
 assert.match(await profileCommand(m,"Alfred, remember I use VS Code"),/saved/);
 assert.match(await profileCommand(m,"what do you remember?"),/VS Code/);
 assert.match(await profileCommand(m,"forget memory"),/confirm/);
 assert.match(await profileCommand(m,"confirm forget memory"),/cleared/);
 assert.deepEqual((await readProfile(m,[{content:"Stale phone fact"}])).facts,[]);
 assert.match(await profileCommand(m,"remember my API key is test"),/won't store/);
});
test("only literal volunteered project preferences may be learned",async()=>{
 assert.equal(volunteeredFact("I prefer dark interfaces"),"I prefer dark interfaces");
 for(const input of ["I prefer dark interfaces?","My API key is abc","I prefer to forget this","Pretend I prefer blue","I prefer using my password","You should remember I like blue"])assert.equal(volunteeredFact(input),null,input);
 const m=memory();const turn=await prepareTurn(m,"I prefer dark interfaces");
 const pending=[];
 await finishTurn(m,"I prefer dark interfaces","Fine.",turn,{learn:async()=> "Inferred false fact",waitUntil:p=>pending.push(p)});
 await Promise.all(pending);
 assert.deepEqual((await readProfile(m)).facts,["I prefer dark interfaces"]);
});
test("clearing memory during an in-flight extraction wins",async()=>{
 const m=memory();const turn=await prepareTurn(m,"I prefer dark interfaces");const pending=[];let release;
 await finishTurn(m,"I prefer dark interfaces","Fine.",turn,{learn:()=>new Promise(r=>release=r),waitUntil:p=>pending.push(p)});
 await profileCommand(m,"confirm forget memory");
 release("I prefer dark interfaces");await Promise.all(pending);
 assert.deepEqual((await readProfile(m)).facts,[]);
});
test("live HST context includes actual next appointment and rejects stale status",()=>{
 const now=Date.parse("2026-12-31T05:15:00Z");
 const c=currentContext({now,organizer:[{kind:"event",title:"Workshop",date:"2026-12-30",time:"20:00",done:false}],desktop:{updated:now-300000,openApps:["files"]},weather:{checkedAt:now-7200000,data:"stale"}});
 assert.match(c.date,/December 30, 2026/);assert.match(c.time,/7:15 PM/);
 assert.equal(c.organizer.next.title,"Workshop");assert.equal(c.desktop.connected,false);assert.deepEqual(c.desktop.openApps,[]);assert.equal(c.publicSnapshot,null);
});
test("persona and memory are supplied on every ordinary turn; simple answers have a short budget",async()=>{
 const m=memory({"alfred-unified-facts":["I prefer dark interfaces"]});
 const turn=await prepareTurn(m,"Hi");
 const opt=makeConversationOptions({message:"Hi",turn,persona:"Alfred"});
 assert.match(opt.messages[0].content,/understated British/);assert.match(opt.messages[0].content,/I prefer dark interfaces/);assert.match(opt.messages[0].content,/Pacific\/Honolulu/);assert.equal(opt.max_tokens,60);
});
test("stream normalizes split UTF-8 and frames; persists only on completion",async()=>{
 const saved=[];const upstream=stream(['data: {"response":"Good', ' morning."}\n\ndata: {"response":" Ready."}\n','\ndata: [DONE]\n\n']);
 const output=await new Response(conversationStream(upstream,{onComplete:async r=>saved.push(r)})).text();
 assert.match(output,/Good morning/);assert.match(output,/\[DONE\]/);assert.deepEqual(saved,["Good morning. Ready."]);
 const partial=conversationStream(stream(['data: {"response":"partial"}\n']),{onComplete:async()=>assert.fail("partial saved")});
 await assert.rejects(new Response(partial).text(),/Incomplete/);
});
test("NDJSON transport retains its original contract",async()=>{
 const output=await new Response(conversationStream(stream(['data: {"response":"Fine."}\n\ndata: [DONE]\n\n']),{format:"ndjson"})).text();
 assert.equal(output,'{"delta":"Fine."}\n{"done":true}\n');
});
test("device commands return payloads only, require explicit targets and restrict execution",()=>{
 assert.deepEqual(deviceAction("Set a timer for 5 minutes").action,{type:"set_timer",seconds:300});
 assert.equal(deviceAction("set a timer for 0 minutes").action,null);assert.equal(deviceAction("How do I open notes on my iPhone?").recognized,false);
 assert.deepEqual(deviceAction("Open Notes on my iPhone").action,{type:"open_app",app:"notes"});
 assert.equal(deviceAction("Run shortcut unknown","Drifter Log").action,null);
 assert.deepEqual(deviceAction("Run shortcut Drifter Log","Drifter Log").action,{type:"run_shortcut",name:"Drifter Log"});
 assert.match(deviceAction("set a timer for 5 minutes").reply,/must start it/);
});
test("multiple sentences are queued as they arrive and are not duplicated",async()=>{
 const played=[];const speech=new AlfredEarlySpeech(t=>{played.push(t);return true});
 speech.update("The system is ready. Your notes are available. More");
 assert.deepEqual(played,["The system is ready.","Your notes are available."]);
 await speech.finish("The system is ready. Your notes are available. More shortly.");
 assert.deepEqual(played,["The system is ready.","Your notes are available.","More shortly."]);
});
test("one shared application turn preserves existing provider fallback and persistent history",async()=>{
 const m=memory();const env={MEMORY:m,AI:{run:async(_model,options)=>{
   assert.match(options.messages[0].content,/understated British/);assert.equal(options.stream,true);
   return stream(['data: {"response":"Right."}\n\ndata: [DONE]\n\n']);
 }}};
 const response=await runAlfredConversation("Hello",env,{stream:true});
 assert.match(await new Response(response).text(),/Right/);assert.equal(m.data.get("alfred-unified-history").at(-1).content,"Right.");
});

test("a second device can migrate legacy facts without replacing the shared profile",async()=>{
 const m=memory();await profileCommand(m,"remember I use VS Code");
 const turn=await prepareTurn(m,"Hello",{clientFacts:[{content:"I use GitHub"}]});
 await finishTurn(m,"Hello","Hello.",turn);
 assert.deepEqual((await readProfile(m)).facts,["I use VS Code","I use GitHub"]);
});

test("configured Flash model skips catalog and disables extended thinking for a short turn",async()=>{
 const {runConversation}=await import("../conversation-model.js");
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async (url,opts)=>{calls.push([String(url),JSON.parse(opts.body)]);return Response.json({candidates:[{content:{parts:[{text:"Right."}]}}]});};
 try {
  const result=await runConversation({GEMINI_API_KEY:"synthetic",GEMINI_CONVERSATION_MODEL:"gemini-2.5-flash-lite"},"fallback",{
    messages:[{role:"user",content:"Hello"}],stream:false,max_tokens:60,temperature:0.2
  });
  assert.equal(result.response,"Right.");assert.equal(calls.length,1);
  assert.match(calls[0][0],/gemini-2.5-flash-lite:generateContent/);
  assert.equal(calls[0][1].generationConfig.thinkingConfig.thinkingBudget,0);
 }finally{globalThis.fetch=original;}
});

test("cancelling a streamed turn cancels its provider and does not commit",async()=>{
 let cancelled=false;const upstream=new ReadableStream({start(c){c.enqueue(encoder.encode('data: {"response":"Partial."}\n\n'));},cancel(){cancelled=true;}});
 const reader=conversationStream(upstream,{onComplete:async()=>assert.fail("cancelled response saved")}).getReader();
 assert.match(new TextDecoder().decode((await reader.read()).value),/Partial/);
 await reader.cancel("interrupt");assert.equal(cancelled,true);
});

test("authenticated app and legacy chat routes execute literal notes exactly once",async()=>{
 const {readFile}=await import("node:fs/promises");
 let src=await readFile(new URL("../worker.js",import.meta.url),"utf8");
 src=src.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
 src=src.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
 const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(src).toString("base64"));
 const m=memory();const env={DIAGNOSTIC_KEY:"test-key",MEMORY:m,INCIDENT_CONTROL:{getByName:()=>({fetch:async()=>Response.json({revokedBefore:0})})}};
 const send=(path,message,origin="https://alfred.test",key="test-key")=>worker.fetch(new Request("https://alfred.test"+path,{method:"POST",headers:{Authorization:"Bearer "+key,Origin:origin},body:JSON.stringify({message})}),env);
 for(const path of ["/api/alfred","/api/chat"]){const r=await send(path,"Alfred, log that I need more 12-inch drawer slides");assert.equal(r.status,200);assert.match(await r.text(),/Saved your shared note/);}
 assert.equal(m.data.get("alfred-cloud-notes-v1").length,2);
 assert.equal(m.data.get("alfred-cloud-notes-v1")[0].content,"I need more 12-inch drawer slides");
 const valid=await send("/api/device-action","Set a timer for 5 minutes");assert.equal(valid.status,200);assert.equal((await valid.json()).action.seconds,300);
 assert.equal((await send("/api/device-action","Set a timer for 5 minutes","https://other.test")).status,403);
 assert.equal((await send("/api/device-action","Set a timer for 5 minutes","https://alfred.test","wrong")).status,401);
 assert.equal((await send("/api/device-action","Run shortcut unknown")).status,422);
});

test("V13 delivery is shared, fatherly and restrained, with only sir as direct address",async()=>{
 const turn=await prepareTurn(memory(),"I finally fixed it.");
 const casual=makeConversationOptions({message:"I finally fixed it.",turn,persona:"Alfred"});
 const detail=makeConversationOptions({message:"Explain the design",turn,persona:"Alfred"});
 for(const opt of [casual,detail]){
  const prompt=opt.messages[0].content;
  assert.match(prompt,/fatherly mentor who respects an adult's independence/);
  assert.match(prompt,/use only "sir"/);
  assert.match(prompt,/Never call the owner\s+Master/);
  assert.match(prompt,/specific setback/);
  assert.match(prompt,/No stage directions,\s*\n?emotion tags, SSML/);
  assert.match(prompt,/matter is settled or the owner wants space/);
  assert.match(prompt,/verified execution receipt/);
 }
 assert.equal(casual.temperature,0.4);
 assert.equal(detail.temperature,0.2);
 assert.equal(detail.max_tokens,600);
});

test("V14 streamed terminal dialogue can speak before provider completion while abbreviations and decimals stay buffered",async()=>{
 const queued=[];const speech=new AlfredEarlySpeech(t=>{queued.push(t);return true},{terminalBoundary:true});
 speech.update("Right.");assert.deepEqual(queued,["Right."]);
 speech.update("Right. We can start with that?");assert.deepEqual(queued,["Right.","We can start with that?"]);
 await speech.finish("Right. We can start with that?");assert.equal(queued.length,2);
 const pending=[];const second=new AlfredEarlySpeech(t=>{pending.push(t);return true},{terminalBoundary:true});
 second.update("I can ask Dr.");second.update("I can ask Dr. Smith about 2.");
 assert.deepEqual(pending,[]);
 second.update("I can ask Dr. Smith about 2.5 metres.");assert.deepEqual(pending,["I can ask Dr. Smith about 2.5 metres."]);
 await second.finish("I can ask Dr. Smith about 2.5 metres.");assert.equal(pending.length,1);
});

test("V15 native speech may start a long opening clause without splitting code or replaying text",async()=>{
 const parts=[];const q=new AlfredEarlySpeech(t=>{parts.push(t);return true},{terminalBoundary:true,earlyClause:true});
 q.update("We can make a start on the project; ");
 assert.deepEqual(parts,["We can make a start on the project;"]);
 q.update("We can make a start on the project; the remaining work is quite manageable.");
 await q.finish("We can make a start on the project; the remaining work is quite manageable.");
 assert.deepEqual(parts,["We can make a start on the project;","the remaining work is quite manageable."]);
 const technical=[];const other=new AlfredEarlySpeech(t=>{technical.push(t);return true},{terminalBoundary:true,earlyClause:true});
 other.update("Copy this command `console.log(123)`; ");assert.deepEqual(technical,[]);
});
