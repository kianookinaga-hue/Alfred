import test from "node:test";import assert from "node:assert/strict";import {ownerGate} from "../owner-access.js";
test("setup is discoverable from login and returns to setup after fresh authentication",async()=>{
 const env={DIAGNOSTIC_KEY:"fixture-key",OWNER_ATTEMPTS:{limit:async()=>({success:true})},INCIDENT_CONTROL:{}};
 const send=(path,opts={})=>{const url=new URL("https://test.invalid"+path);return ownerGate(new Request(url,opts),env,url)};
 const page=await send("/unlock");assert.equal(page.headers.get("Referrer-Policy"),"same-origin");assert.match(await page.text(),/CODEWORD SETUP/);
 assert.equal((await send("/codeword/setup")).headers.get("Location"),"/unlock?setup=1");
 const r=await send("/unlock",{method:"POST",headers:{Origin:"https://test.invalid"},body:new URLSearchParams({key:"fixture-key",setup:"1"})});
 assert.equal(r.status,303);assert.equal(r.headers.get("Location"),"/codeword/setup");
 const setup=await send("/codeword/setup",{headers:{Cookie:r.headers.get("Set-Cookie").split(";")[0]}});
 assert.equal(setup.status,200);assert.equal(setup.headers.get("Referrer-Policy"),"same-origin");assert.match(await setup.text(),/SAVE PRIVATE CODEWORD/);
 assert.equal((await send("/unlock",{method:"POST",headers:{Origin:"null"},body:new URLSearchParams({key:"fixture-key"})})).status,403);
});
