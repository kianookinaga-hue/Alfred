import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
let source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
source=source.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
source=source.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const request=()=>new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify({message:"Tell me something encouraging."})});
test("real chat route answers despite an unavailable optional public-intel observation",async()=>{
 let captured;const data=new Map();
 const MEMORY={async get(key){if(key==="alfred-public-intel-v1")throw Error("temporarily unavailable");return data.get(key)??null},async put(key,value){data.set(key,JSON.parse(value))}};
 const r=await worker.fetch(request(),{DIAGNOSTIC_KEY:"local-test",MEMORY,AI:{async run(_model,input){captured=input;return {response:"One thing at a time, sir."}}}});
 assert.equal(r.status,200);assert.match(captured.messages[0].content,/Unavailable context sources: publicIntel/);
 assert.equal((await r.json()).reply,"One thing at a time, sir.");
 assert.equal(data.get("alfred-unified-history").at(-1).content,"One thing at a time, sir.");
});
test("real chat route does not invoke the reasoning model or overwrite facts after required read failure",async()=>{
 let calls=0,writes=0;
 const MEMORY={async get(key){if(key==="alfred-unified-facts")throw Error("required key read failed");return null},async put(){writes++}};
 const r=await worker.fetch(request(),{DIAGNOSTIC_KEY:"local-test",MEMORY,AI:{async run(){calls++;return {response:"unexpected"}}}});
 assert.equal(r.status,503);assert.equal(calls,0);assert.equal(writes,0);
});
test("primary spoken chat route includes delivery examples in the actual reasoning request",async()=>{
 let captured;const data=new Map();
 const MEMORY={async get(key){return data.get(key)??null},async put(key,value){data.set(key,JSON.parse(value))}};
 const q=new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify({message:"I finally got it working.",stream:true})});
 const response=await worker.fetch(q,{DIAGNOSTIC_KEY:"local-test",MEMORY,AI:{async run(_model,input){captured=input;return new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"Excellent. That took perseverance."}\\n\\ndata: [DONE]\\n\\n'.replaceAll("\\n","\n")));c.close()}})}}});
 assert.equal(response.status,200);const body=await response.text();
 assert.match(captured.messages[0].content,/DELIVERY COACH/);
 assert.match(captured.messages[0].content,/These words will be spoken aloud/);
 assert.match(captured.messages[0].content,/confirmed tool receipts always take priority/);
 assert.equal(captured.temperature,.2);
 assert.match(body,/Excellent. That took perseverance/);
});
test("opt-in interactive voice uses the existing Workers AI stream immediately even with Gemini configured, and bounds optional context",async()=>{
 const reads=[],data=new Map();let model,captured,external=0;
 const MEMORY={async get(key){reads.push(key);if(key==="alfred-public-intel-v1")return new Promise(()=>{});return data.get(key)??null;},async put(key,value){data.set(key,JSON.parse(value));}};
 const q=new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify({message:"Tell me something encouraging.",stream:true})});
 const original=globalThis.fetch;
 globalThis.fetch=async()=>{external++;throw Error("Unexpected external provider call");};
 try{
  const response=await worker.fetch(q,{DIAGNOSTIC_KEY:"local-test",GEMINI_API_KEY:"synthetic",ALFRED_VOICE_WORKERS_FIRST:"1",MEMORY,AI:{async run(m,input){model=m;captured=input;return new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: {"response":"One step at a time."}\n\ndata: [DONE]\n\n'));c.close();}});}}});
  assert.equal(response.status,200);assert.match(await response.text(),/One step at a time/);
  assert.equal(external,0);assert.match(model,/llama/);assert.equal(captured.interactiveVoice,undefined);
  assert.match(captured.messages[0].content,/Unavailable context sources: publicIntel/);
  assert.ok(reads.includes("alfred-unified-history")&&reads.includes("alfred-unified-facts"));
  assert.equal(data.get("alfred-unified-history").at(-1).content,"One step at a time.");
 }finally{globalThis.fetch=original;}
});
