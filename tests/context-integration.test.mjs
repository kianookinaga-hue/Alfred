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
