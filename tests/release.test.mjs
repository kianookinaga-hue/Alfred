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
test("static assets and browser sockets require owner authentication",async()=>{
 let served=0;
 const env={DIAGNOSTIC_KEY:"local-test",OWNER_ATTEMPTS:{limit:async()=>({success:true})},ASSETS:{fetch:async()=>{served++;return new Response("Alfred")}}};
 const req=(path,options)=>new Request("https://test.invalid"+path,options);
 assert.equal((await worker.fetch(req("/"),env)).status,303);
 assert.equal((await worker.fetch(req("/index.html"),env)).status,303);
 assert.equal((await worker.fetch(req("/app.js"),env)).status,404);
 assert.equal((await worker.fetch(req("/models/model.onnx"),env)).status,404);
 assert.equal((await worker.fetch(req("/api/live-transcribe"),env)).status,401);
 assert.equal((await worker.fetch(req("/api/speech-bridge"),env)).status,401);
 assert.equal(served,0);
 const login=(key,origin="https://test.invalid")=>worker.fetch(req("/unlock",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key})}),env);
 assert.equal((await login("wrong")).status,401);
 assert.equal((await login("local-test","https://elsewhere.invalid")).status,403);
 const session=await login("local-test");assert.equal(session.status,303);
 const cookie=session.headers.get("Set-Cookie");assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
 const page=await worker.fetch(req("/",{headers:{Cookie:cookie.split(";")[0]}}),env);
 assert.equal(await page.text(),"Alfred");assert.equal(page.headers.get("Cache-Control"),"private, no-store");
 assert.equal((await worker.fetch(req("/",{headers:{Cookie:cookie.split(";")[0]+"x"}}),env)).status,303);
 assert.equal((await worker.fetch(req("/",{headers:{Cookie:cookie.split(";")[0]}}),{...env,DIAGNOSTIC_KEY:"rotated"})).status,303);
 env.OWNER_ATTEMPTS.limit=async()=>({success:false});
 assert.equal((await login("local-test")).status,429);
});
test("ordinary non-greeting conversation makes no tool-selection call",async()=>{
 const original=globalThis.fetch;let networkCalls=0;
 globalThis.fetch=async()=>{networkCalls++;throw Error("unexpected provider lookup")};
 try {
 const r=await worker.fetch(new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:JSON.stringify({message:"Tell me something encouraging."})}),{DIAGNOSTIC_KEY:"local-test",MEMORY:{get:async()=>null,put:async()=>{}},AI:{run:async()=>({response:"One step at a time."})}});
 assert.equal(r.status,200);assert.equal((await r.json()).reply,"One step at a time.");assert.equal(networkCalls,0);
 }finally{globalThis.fetch=original}
});
test("personal tools execute once and return receipts without an unused second generation",async()=>{
 const original=globalThis.fetch;let generations=0;
 globalThis.fetch=async url=>{
 if(String(url).includes("models?page"))return Response.json({models:[{name:"models/gemini-3.5-flash-lite",supportedGenerationMethods:["generateContent"]}]});
 generations++;return Response.json({candidates:[{content:{role:"model",parts:[{functionCall:{name:"list_organizer",args:{}}}]}}]});
 };
 try {
 const r=await worker.fetch(new Request("https://test.invalid/api/intent",{method:"POST",headers:{Authorization:"Bearer local-test"},body:JSON.stringify({text:"Read my schedule and tell me what is coming up"})}),{DIAGNOSTIC_KEY:"local-test",GEMINI_API_KEY:"fake-key",MEMORY:{get:async()=>[]}});
 assert.equal((await r.json()).handled,true);assert.equal(generations,1);
 }finally{globalThis.fetch=original}
});
test("voice keeps the enrolled voice, uses streaming Flash and exposes quota errors",async()=>{
 const original=globalThis.fetch;let url,body;
 globalThis.fetch=async(u,o)=>{url=String(u);body=JSON.parse(o.body);return new Response("",{status:429})};
 try {
 const r=await worker.fetch(new Request("https://test.invalid/api/voice?stream=1",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify({text:"Testing"})}),{DIAGNOSTIC_KEY:"local-test",ELEVENLABS_API_KEY:"sk_test"});
 assert.match(url,/uGzSA2XukMgWDH5aedwx\/stream/);assert.equal(body.model_id,"eleven_flash_v2_5");
 assert.equal(body.seed,2022);assert.equal(body.voice_settings.stability,0.82);
 assert.equal(r.status,429);assert.equal((await r.json()).code,"elevenlabs_rate_limited");
 }finally{globalThis.fetch=original}
});
test("spoken note requests return saved content even without Gemini",async()=>{
 const r=await worker.fetch(new Request("https://test.invalid/api/alfred",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:JSON.stringify({message:"Read my notes",stream:true})}),{DIAGNOSTIC_KEY:"local-test",MEMORY:{get:async k=>k==="alfred-cloud-notes-v1"?[{title:"Test note",content:"Confirmed stored content"}]:null}});
 assert.equal(r.status,200);
 assert.match(r.headers.get("Content-Type"),/text\/event-stream/);
 assert.match(await r.text(),/Confirmed stored content/);
});


test("authenticated workspace reads bypass Gemini in both conversational routes",async()=>{
 const env={DIAGNOSTIC_KEY:"local-test",MEMORY:{list:async()=>({keys:[{metadata:{name:"shared-test.txt"}}]}),get:async()=>null}};
 for(const [path,body] of [["/api/alfred",{message:"List shared files"}],["/api/intent",{text:"List shared files"}]]){
 const r=await worker.fetch(new Request("https://test.invalid"+path,{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:JSON.stringify(body)}),env);
 assert.equal(r.status,200);assert.match((await r.json()).reply,/shared-test.txt/);
 }
});


test("both authenticated Alfred endpoints read shared document bytes without Gemini",async()=>{
 const id="11111111-1111-4111-8111-111111111111",bytes=new TextEncoder().encode("Confirmed document content");
 const env={DIAGNOSTIC_KEY:"local-test",MEMORY:{list:async()=>({keys:[{metadata:{id,name:"proof.txt",size:bytes.length}}]}),getWithMetadata:async()=>({value:bytes,metadata:{id,name:"proof.txt"}})}};
 for(const [path,body] of [["/api/alfred",{message:"Read proof.txt"}],["/api/intent",{text:"Read proof.txt"}]]){
 const r=await worker.fetch(new Request("https://test.invalid"+path,{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:JSON.stringify(body)}),env);
 assert.equal(r.status,200);assert.match((await r.json()).reply,/Confirmed document content/);
 }
});

test("natural spoken requests execute a validated workspace function through both authenticated interfaces",async()=>{
 const original=globalThis.fetch,key="alfred-cloud-notes-v1",data=new Map([[key,[{id:"n",title:"Training",content:"Old"}]]]);
 let generations=0;
 globalThis.fetch=async(url,options)=>{
   if(String(url).includes("models?page"))return Response.json({models:[{name:"models/gemini-3.5-flash-lite",supportedGenerationMethods:["generateContent"]}]});
   generations++;const body=JSON.parse(options.body);
   assert.ok(body.tools[0].functionDeclarations.some(f=>f.name==="workspace_request"));
   assert.match(body.systemInstruction.parts[0].text,/"Training"/);
   return Response.json({candidates:[{content:{role:"model",parts:[{functionCall:{name:"workspace_request",args:{operation:"append_note",target:"Training",content:"Run tomorrow"}}}]}}]});
 };
 const env={DIAGNOSTIC_KEY:"local-test",GEMINI_API_KEY:"fake-key",MEMORY:{get:async k=>data.get(k)||null,put:async(k,v)=>data.set(k,JSON.parse(v)),list:async()=>({keys:[]})}};
 try{
   for(const [path,body] of [["/api/alfred",{message:"Could you add run tomorrow to my training note?"}],["/api/intent",{text:"Could you add run tomorrow to my training note?"}]]){
     const r=await worker.fetch(new Request("https://test.invalid"+path,{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:JSON.stringify(body)}),env);
     assert.equal(r.status,200);assert.match((await r.json()).reply,/Saved/);
   }
   assert.equal(generations,2);assert.equal(data.get(key)[0].content,"Old\nRun tomorrow\nRun tomorrow");
 }finally{globalThis.fetch=original;}
});


test("live voice API sends only the spoken answer and does not synthesize a bibliography",async()=>{
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response(new Uint8Array([1,2]),{headers:{"Content-Type":"audio/pcm"}});};
 const env={DIAGNOSTIC_KEY:"local-test",ELEVENLABS_API_KEY:"sk_test"};
 const send=(text,previousText)=>worker.fetch(new Request("https://test.invalid/api/voice?stream=1",{method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test","Content-Type":"application/json"},body:JSON.stringify({text,previousText})}),env);
 try{
   const spoken=await send("Expect rain tonight [1].\nSources: NWS. Retrieved 2026-12-09T03:00:00Z.","Earlier forecast. Sources: NWS.");
   assert.equal(spoken.status,200);
   assert.equal(calls[0].text,"Expect rain tonight.");
   assert.equal(calls[0].previous_text,"Earlier forecast.");
   assert.equal((await send("Sources: NWS.")).status,204);
   assert.equal(calls.length,1);
 }finally{globalThis.fetch=original;}
});

test("incident lockdown requires both a valid browser session and fresh owner credential",async()=>{
 const {IncidentControl}=await import("../incident-control.js");
 const map=new Map();const tx={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const control=new IncidentControl({storage:{transaction:fn=>fn(tx)}});
 const env={DIAGNOSTIC_KEY:"local-test",OWNER_ATTEMPTS:{limit:async()=>({success:true})},INCIDENT_CONTROL:{getByName:()=>({fetch:(url,opts)=>control.fetch(new Request(url,opts))})}};
 const send=(path,opts={})=>worker.fetch(new Request("https://test.invalid"+path,opts),env);
 const post={method:"POST",headers:{Origin:"https://test.invalid",Authorization:"Bearer local-test"},body:"{}"};
 assert.equal((await send("/api/security",post)).status,401);
 const login=await send("/unlock",{method:"POST",headers:{Origin:"https://test.invalid","Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:"local-test"})});
 assert.equal(login.status,303);
 const Cookie=login.headers.get("Set-Cookie").split(";")[0];
 assert.equal((await send("/api/security",{headers:{Cookie}})).status,200);
 assert.equal((await send("/api/security",{...post,headers:{Origin:"https://test.invalid",Cookie}})).status,401);
 assert.equal((await send("/api/security",{...post,headers:{...post.headers,Cookie}})).status,200);
 assert.equal((await send("/api/status",post)).status,423);
 assert.equal((await send("/",{headers:{Cookie}})).status,423);
});

test("BatCalendar handles simple schedule reads directly without Gemini",async()=>{
 const original=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error("unnecessary provider lookup")};
 try {
 const r=await worker.fetch(new Request("https://test.invalid/api/intent",{method:"POST",headers:{Authorization:"Bearer local-test"},body:JSON.stringify({text:"Read my schedule"})}),{DIAGNOSTIC_KEY:"local-test",MEMORY:{get:async()=>[{id:"a",title:"Calendar check",kind:"task",date:"",time:"",done:false}]}});
 const result=await r.json();assert.equal(result.handled,true);assert.match(result.reply,/Calendar check/);assert.equal(calls,0);
 }finally{globalThis.fetch=original}
});

test("foreground Whisper route requires bearer authorization and same origin",async()=>{
 const req=(headers)=>new Request("https://test.invalid/api/voice-transcribe",{method:"POST",headers,body:new Uint8Array(32044)});
 const env={DIAGNOSTIC_KEY:"local-test"};
 assert.equal((await worker.fetch(req({Origin:"https://test.invalid","Content-Type":"audio/wav"}),env)).status,401);
 assert.equal((await worker.fetch(req({Origin:"https://other.invalid",Authorization:"Bearer local-test","Content-Type":"audio/wav"}),env)).status,403);
});

test("private speech lab and local weight assets require owner authorization; lab CSP blocks network uploads",async()=>{
 const env={DIAGNOSTIC_KEY:"local-test",OWNER_ATTEMPTS:{limit:async()=>({success:true})},ASSETS:{fetch:async()=>new Response("test")}};
 const req=(path,options)=>new Request("https://test.invalid"+path,options);
 assert.equal((await worker.fetch(req("/speech-lab.html"),env)).status,303);
 assert.equal((await worker.fetch(req("/hearing-model-v1.js"),env)).status,404);
 const login=await worker.fetch(req("/unlock",{method:"POST",headers:{Origin:"https://test.invalid","Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key:"local-test"})}),env);
 const Cookie=login.headers.get("Set-Cookie").split(";")[0];
 const page=await worker.fetch(req("/speech-lab.html",{headers:{Cookie}}),env);
 assert.equal(page.status,200);assert.match(page.headers.get("Content-Security-Policy"),/connect-src 'none'/);
 assert.match(page.headers.get("Content-Security-Policy"),/media-src blob:/);
 assert.equal((await worker.fetch(req("/hearing-model-v1.js",{headers:{Cookie}}),env)).status,200);
 const trainer=await worker.fetch(req("/speech-lab-trainer.js",{headers:{Cookie}}),env);
 assert.match(trainer.headers.get("Content-Security-Policy"),/connect-src 'none'/);
});
