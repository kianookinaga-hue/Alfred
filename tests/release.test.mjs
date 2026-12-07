import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
// Node exercises request routing. Wrangler separately validates the real Worker bundle.
let source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
source=source.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint {}");
source=source.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
test("Alfred rejects unauthenticated API calls and unsupported methods",async()=>{
 assert.equal((await worker.fetch(new Request("https://test.invalid/api/status",{method:"POST"}),{DIAGNOSTIC_KEY:"local-test"})).status,401);
 assert.equal((await worker.fetch(new Request("https://test.invalid/api/status"),{})).status,405);
});
test("Alfred status reads local memory with the test credential",async()=>{
 const r=await worker.fetch(new Request("https://test.invalid/api/status",{method:"POST",headers:{Authorization:"Bearer local-test"}}),{DIAGNOSTIC_KEY:"local-test",MEMORY:{get:async()=>({cycles:4})}});
 assert.equal(r.status,200);assert.equal((await r.json()).cycles,4);
 assert.equal(r.headers.get("Cache-Control"),"no-store");
});
test("static assets route to the assets binding",async()=>{
 const r=await worker.fetch(new Request("https://test.invalid/"),{ASSETS:{fetch:async()=>new Response("Alfred")}});
 assert.equal(await r.text(),"Alfred");
});
