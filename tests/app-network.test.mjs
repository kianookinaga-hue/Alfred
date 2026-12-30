import test from "node:test";
import assert from "node:assert/strict";
import {NETWORK_APPS,appNetworkIntent,appNetworkReply,appNetworkResponse,appNetworkSnapshot} from "../app-network.js";
const NOW=1000000;
function env(){
 const calls=[];
 const e={MEMORY:{get:async(k)=>{calls.push(k);return ({
 "batcomputer-bridge-status-v1":{updated:NOW-1000,openApps:["private activity"]},
 "alfred-organizer-v1":[{title:"private calendar title"}]
 })[k]??null;},list:async(options)=>{calls.push(options);return {list_complete:true,keys:[{metadata:{name:"private.jpg"}}]};}},
 JOURNAL_STORE:{getByName(name){assert.equal(name,"personal");return {async fetch(url,opts){calls.push(JSON.parse(opts.body));return Response.json({total:2,entries:[{body:"private journal content"}]});}}}}};
 return {e,calls};
}
test("catalog includes every verified current app, no invented tracker deployment or arbitrary URLs",()=>{
 assert.deepEqual(NETWORK_APPS.map(a=>a.id),["batcomputer-os","alfred","batcalendar","batvision","honolulu-project","batnav","batgarage","batcomms","alfred-speech-core","bat-tracker"]);
 assert.equal(NETWORK_APPS.find(a=>a.id==="bat-tracker").url,null);
 for(const a of NETWORK_APPS.filter(a=>a.url)){const u=new URL(a.url);assert.equal(u.protocol,"https:");assert.match(u.hostname,/^[a-z0-9-]+\.kianookinaga\.workers\.dev$/);}
 assert.match(NETWORK_APPS.find(a=>a.id==="batcomms").connection,/link only/);
});
test("only explicit exact app commands match; no vague action, URLs, messages, tracking, or desktop regressions",()=>{
 for(const [input,id] of [["Hey Alfred, please open BatNav.","batnav"],["launch BatComms","batcomms"],["open BatCalendar","batcalendar"],["open Drifter Log","honolulu-project"],["open BatVision","batvision"],["open BatGarage","batgarage"],["open BatComputer","batcomputer-os"],["open speech core","alfred-speech-core"],["open Bat Tracker","bat-tracker"]])assert.deepEqual(appNetworkIntent(input),{kind:"app",id});
 for(const input of ["do not open BatNav","open https://evil.invalid","tell me how to open BatNav","open BatNav and track Kyan","read BatComms messages","show BatCalendar","show Honolulu Project","open files","open notes","open Alfred","open BatNav?app=else","ordinary conversation"])assert.equal(appNetworkIntent(input),null);
 assert.deepEqual(appNetworkIntent("check app connections"),{kind:"status"});
});
test("actual read-only checks use only existing stores and redact personal data",async()=>{
 const {e,calls}=env();const result=await appNetworkSnapshot(e,NOW);
 assert.deepEqual(result.checks,{desktop:{state:"recent",lastSync:NOW-1000},calendar:{state:"available",count:1},library:{state:"available",count:1},journal:{state:"available",count:2}});
 assert.deepEqual(calls,["batcomputer-bridge-status-v1","alfred-organizer-v1",{prefix:"shared-library:file:",limit:100},{action:"honolulu-list",query:"",limit:1}]);
 assert.doesNotMatch(JSON.stringify(result),/private activity|private calendar|private\.jpg|private journal/);
});
test("partial failures and stale or future desktop timestamps never imply connectivity",async()=>{
 const {e}=env();e.MEMORY.get=async k=>k.includes("status")?{updated:NOW-120000}:{bad:true};
 e.MEMORY.list=async()=>{throw Error("unavailable");};
 e.JOURNAL_STORE.getByName=()=>({fetch:async()=>new Response(null,{status:500})});
 const r=await appNetworkSnapshot(e,NOW);
 assert.equal(r.checks.desktop.state,"stale");
 for(const k of ["calendar","library","journal"])assert.equal(r.checks[k].state,"unavailable");
 e.MEMORY.get=async()=>({updated:NOW+1});
 assert.equal((await appNetworkSnapshot(e,NOW)).checks.desktop.state,"not-confirmed");
 assert.equal((await appNetworkSnapshot({},NOW)).checks.desktop.state,"unavailable");
});
test("launch requests prepare an allowlisted link, do not read data, send commands or use external APIs",async()=>{
 const {e,calls}=env();
 assert.equal((await appNetworkReply("open BatComms",e)).launchPath,"/app-network.html?app=batcomms");
 assert.match((await appNetworkReply("open BatTracker",e)).reply,/no verified live deployment/);
 assert.equal((await appNetworkReply("open App Network",e)).launchPath,"/app-network.html");
 assert.deepEqual(calls,[]);
});
test("hub contains only catalog links, no injected target, private details or scripts",async()=>{
 const {e}=env();
 const res=await appNetworkResponse(new Request("https://test.invalid/app-network.html?app=%3Cscript%3Eevil%3C%2Fscript%3E"),e);
 const html=await res.text();
 assert.equal(res.status,200);assert.match(res.headers.get("Cache-Control"),/no-store/);
 assert.match(res.headers.get("Content-Security-Policy"),/default-src 'none'/);
 assert.doesNotMatch(html,/<script|evil|private calendar title|private\.jpg|private journal content/);
 assert.match(html,/href="https:\/\/batcomms\.kianookinaga\.workers\.dev\//);
 const target=await appNetworkResponse(new Request("https://test.invalid/app-network.html?app=batnav"),e);
 assert.match(await target.text(),/class="selected"><div><h2>BatNav/);
 assert.equal((await appNetworkResponse(new Request("https://test.invalid/app-network.html",{method:"POST"}),e)).status,405);
});

// Exercise the real Worker routing under Node, replacing only the platform
// WorkerEntrypoint constructor exactly as the project's release tests do.
import {readFile} from "node:fs/promises";
let source=await readFile(new URL("../worker.js",import.meta.url),"utf8");
source=source.replace('import { WorkerEntrypoint } from "cloudflare:workers";',"class WorkerEntrypoint { constructor(ctx,env){this.ctx=ctx;this.env=env;} }");
source=source.replace(/(from\s+["'])(\.\/[^"']+)(["'])/g,(_,a,p,b)=>a+new URL("../"+p,import.meta.url).href+b);
const {default:worker,AlfredCore}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
function securedEnv(){
 const {e,calls}=env();
 let state={locked:false,revokedBefore:0,codewordVersion:""};
 e.DIAGNOSTIC_KEY="synthetic-local-key";e.OWNER_ATTEMPTS={limit:async()=>({success:true})};
 e.INCIDENT_CONTROL={getByName:()=>({fetch:async()=>Response.json(state)})};
 return {e,calls,setState:s=>{state=s;}};
}
const request=(path,opts)=>new Request("https://test.invalid"+path,opts);
async function login(e){
 const r=await worker.fetch(request("/unlock",{method:"POST",headers:{Origin:"https://test.invalid","Content-Type":"application/x-www-form-urlencoded"},body:"key=synthetic-local-key"}),e);
 assert.equal(r.status,303);return r.headers.get("Set-Cookie").split(";")[0];
}
test("Alfred public hub/status require the existing owner session, including revocation",async()=>{
 const {e,calls,setState}=securedEnv();
 assert.equal((await worker.fetch(request("/app-network.html"),e)).status,303);
 assert.equal((await worker.fetch(request("/api/app-network"),e)).status,401);
 assert.equal((await worker.fetch(request("/api/app-network",{headers:{Authorization:"Bearer synthetic-local-key"}}),e)).status,401);
 assert.deepEqual(calls,[]);
 const cookie=await login(e),headers={Cookie:cookie};
 assert.equal((await worker.fetch(request("/app-network.html",{headers}),e)).status,200);
 assert.equal((await worker.fetch(request("/api/app-network",{headers}),e)).status,200);
 assert.equal((await worker.fetch(request("/api/app-network",{method:"POST",headers}),e)).status,405);
 setState({locked:false,revokedBefore:Date.now()+1000,codewordVersion:""});
 assert.equal((await worker.fetch(request("/api/app-network",{headers}),e)).status,401);
});
test("private service entrypoint works only while security available, no public internal route",async()=>{
 const {e,setState}=securedEnv();const core=new AlfredCore({},e);
 const r=await core.fetch(request("/internal/app-network/status"));
 assert.equal(r.status,200);assert.equal((await r.json()).schema,1);
 assert.notEqual((await worker.fetch(request("/internal/app-network/status"),e)).status,200);
 assert.equal((await core.fetch(request("/internal/app-network/status",{method:"POST"}))).status,405);
 setState({locked:true,lockedUntil:Date.now()+100000});
 assert.equal((await core.fetch(request("/internal/app-network/status"))).status,423);
 const noSecurity=new AlfredCore({},{});assert.equal((await noSecurity.fetch(request("/internal/app-network"))).status,503);
});
test("authorized Alfred voice intent returns launch receipt without AI provider or data writes",async()=>{
 const {e,calls}=securedEnv();const cookie=await login(e);
 const r=await worker.fetch(request("/api/intent",{method:"POST",headers:{
   Cookie:cookie,Origin:"https://test.invalid",Authorization:"Bearer synthetic-local-key","Content-Type":"application/json"
 },body:JSON.stringify({text:"open BatComms"})}),e);
 assert.equal(r.status,200);assert.equal((await r.json()).launchPath,"/app-network.html?app=batcomms");
 assert.deepEqual(calls,[]);
});
