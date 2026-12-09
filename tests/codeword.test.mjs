import test from "node:test";import assert from "node:assert/strict";import {validWord,setupPage} from "../codeword.js";import {IncidentControl} from "../incident-control.js";import {ownerGate,ownerSession} from "../owner-access.js";
test("private codeword enrollment, mandatory second check, rotation and session invalidation",async()=>{
 const map=new Map(),tx={get:async k=>map.get(k),put:async(k,v)=>map.set(k,v)};
 const control=new IncidentControl({storage:{transaction:fn=>fn(tx)}});
 const env={DIAGNOSTIC_KEY:"test-primary",OWNER_ATTEMPTS:{limit:async()=>({success:true})},INCIDENT_CONTROL:{getByName:()=>({fetch:(url,opts)=>control.fetch(new Request(url,opts))})}};
 const status=async()=>await(await control.fetch(new Request("https://internal/status",{method:"POST",body:"{}"}))).json();
 const send=async(path,fields,cookie="")=>{const url=new URL("https://test.invalid"+path),state=await status();return ownerGate(new Request(url,fields?{method:"POST",headers:{Origin:url.origin,Cookie:cookie},body:new URLSearchParams(fields)}:{headers:{Cookie:cookie}}),env,url,0,state.codewordVersion)};
 const cookie=r=>r.headers.get("Set-Cookie").split(";")[0];
 const first=cookie(await send("/unlock",{key:"test-primary"}));
 assert.equal((await send("/codeword/setup",{key:"test-primary",next:"Quart",confirm:"Quart"})).status,303);
 assert.equal((await status()).codewordVersion,"");
 assert.equal((await send("/codeword/setup",{key:"test-primary",next:"Quart",confirm:"Quart"},first)).status,303);
 const state=await status();assert.ok(state.codewordVersion);assert.doesNotMatch(JSON.stringify(state),/Quart|salt|hash/);assert.doesNotMatch(JSON.stringify(map.get("incident-v1")),/Quart/);
 assert.equal(await ownerSession(new Request("https://test.invalid",{headers:{Cookie:first}}),env,Date.now(),0,state.codewordVersion),false);
 assert.equal((await send("/api/alfred",{},first)).status,401);
 assert.equal((await send("/unlock",{key:"test-primary"})).status,401);
 const second=cookie(await send("/unlock",{key:"test-primary",codeword:"Quart"}));
 assert.equal(await send("/",null,second),null);
 assert.equal((await send("/codeword/setup",{key:"test-primary",old:"Quart",next:"another private phrase",confirm:"another private phrase"},second)).status,303);
 assert.equal((await send("/",null,second)).status,303);
 assert.equal((await send("/unlock",{key:"test-primary",codeword:"Quart"})).status,401);
 assert.equal((await send("/unlock",{key:"test-primary",codeword:"another private phrase"})).status,303);
});

test("five-character secondary codewords are accepted without removing primary authentication",async()=>{assert.equal(validWord("Quartz".slice(0,5)),true);assert.equal(validWord("abcd"),false);assert.equal(validWord(""),false);assert.equal(validWord(" test"),false);assert.match(await setupPage(false).text(),/minlength="5"/);});
