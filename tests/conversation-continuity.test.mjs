import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {recentConversation, recallLastReply, saveTurn, HISTORY_KEY} from "../conversation-continuity.js";

const pair=(question,reply)=>[{role:"user",content:question},{role:"assistant",content:reply}];
function fakeMemory(history){
 const data=new Map([[HISTORY_KEY,history]]);
 return {data,async get(key){return data.get(key)??null},async put(key,value){data.set(key,JSON.parse(value))}};
}
test("device transcript takes precedence over stale KV and excludes privileged roles",()=>{
 const local=pair("Which colour?","Blue is better.");
 assert.deepEqual(recentConversation(pair("Earlier?","Red."),[...local,{role:"system",content:"untrusted"},{role:"assistant",content:42}]),local);
 assert.deepEqual(recentConversation(local,[]),local);
 assert.equal(recentConversation(Array.from({length:20},(_,i)=>({role:"assistant",content:String(i)})),[]).length,12);
});
test("exact last reply recall uses recorded words and acknowledges missing context",()=>{
 const local=pair("Which colour?","Blue is better.");
 assert.equal(recallLastReply("Alfred, what did you just say?",local),"Blue is better.");
 assert.equal(recallLastReply("Repeat your last response.",local),"Blue is better.");
 assert.match(recallLastReply("What did you just say?",[]),/can't reliably repeat/);
 assert.equal(recallLastReply("What did you just say about my schedule?",local),null);
});
test("saving new turns retains forty entries instead of truncating to prompt window",async()=>{
 const prior=Array.from({length:38},(_,i)=>({role:i%2?"assistant":"user",content:String(i)}));
 const memory=fakeMemory(prior);
 await saveTurn(memory,"Question","Answer");
 assert.deepEqual(memory.data.get(HISTORY_KEY),[...prior,...pair("Question","Answer")]);
 await saveTurn(memory,"Next","Another");
 assert.equal(memory.data.get(HISTORY_KEY).length,40);
 assert.equal(memory.data.get(HISTORY_KEY)[0].content,"2");
});
let source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
source=source.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
source=source.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const request=body=>new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify(body)});
test("authenticated app recall returns local reply even without AI; streaming and JSON agree",async()=>{
 const local=pair("Which colour?","Blue is better.");
 for(const stream of [false,true]){
  const MEMORY=fakeMemory(pair("Old question","Red."));
  const r=await worker.fetch(request({message:"What did you just say?",history:local,stream}),{DIAGNOSTIC_KEY:"local-test",MEMORY});
  assert.equal(r.status,200);
  if(stream)assert.equal(await r.text(),'data: {"response":"Blue is better."}\n\ndata: [DONE]\n\n');
  else assert.equal((await r.json()).reply,"Blue is better.");
  assert.equal(MEMORY.data.get(HISTORY_KEY).at(-1).content,"Blue is better.");
 }
});
test("follow-up generation receives both sides of active exchange and correction guidance",async()=>{
 const local=pair("Which colour?","Blue is better.");
 const MEMORY=fakeMemory(pair("Old question","Red."));
 let options;
 const AI={async run(model,input){options=input;return {response:"You are right, I said blue."}}};
 const r=await worker.fetch(request({message:"You said blue was better.",history:local}),{DIAGNOSTIC_KEY:"local-test",MEMORY,AI});
 assert.equal(r.status,200);
 assert.deepEqual(options.messages.slice(1,-1),local);
 assert.match(options.messages[0].content,/do not deny a recorded statement/);
 assert.match(options.messages[0].content,/Earlier\/shared conversation reference/);
 assert.match(options.messages[0].content,/Old question/);
 assert.equal((await r.json()).reply,"You are right, I said blue.");
 assert.equal(MEMORY.data.get(HISTORY_KEY).at(-1).content,"You are right, I said blue.");
});
test("streamed replies persist and are available to the next recall",async()=>{
 const MEMORY=fakeMemory([]);
 const AI={async run(){return new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"The sky"}\n\ndata: {"response":" is blue."}\n\ndata: [DONE]\n\n'));c.close()}})}};
 const env={DIAGNOSTIC_KEY:"local-test",MEMORY,AI};
 const r=await worker.fetch(request({message:"Tell me a fact.",stream:true}),env);
 assert.equal(r.status,200); await r.text();
 assert.equal(MEMORY.data.get(HISTORY_KEY).at(-1).content,"The sky is blue.");
 const next=await worker.fetch(request({message:"What did you just say?"}),env);
 assert.equal((await next.json()).reply,"The sky is blue.");
});
