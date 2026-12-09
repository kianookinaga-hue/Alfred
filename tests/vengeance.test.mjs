import test from "node:test";import assert from "node:assert/strict";
import {containmentPage} from "../vengeance-screen.js";
import "../vengeance-ui.js";
test("Vengeance uses actual recorded security events, not simulated events",()=>{
 const m=globalThis.VengeanceUI.model,now=Date.now();
 assert.equal(m(null,now).mode,"UNAVAILABLE");
 assert.equal(m({locked:false,events:[]},now).mode,"GUARDED");
 assert.equal(m({locked:false,events:[{kind:"alfred-signin-failed",at:now,count:2}]},now).mode,"CAUTION");
 assert.equal(m({locked:false,events:[{kind:"batcomputer-rate-limited",at:now,count:1}]},now).mode,"ELEVATED");
 assert.equal(m({locked:true,lockedUntil:now+60000,events:[]},now).mode,"CONTAINED");
 assert.equal(m({locked:false,events:[{kind:"alfred-signin-failed",at:now-700000,count:50}]},now).mode,"GUARDED");
});
test("containment warning preserves status 423 without disclosing private incident data",async()=>{
 const state={locked:true,lockedUntil:Date.now()+60000,events:[{secret:"PRIVATE TEST CONTENT"}]};
 const req=path=>new Request("https://test.invalid"+path,{headers:{Accept:"text/html"}});
 const result=containmentPage(req("/"),state);
 assert.equal(result.status,423);const html=await result.text();assert.match(html,/VENGEANCE/);assert.match(html,/ACCESS DENIED/);assert.doesNotMatch(html,/PRIVATE TEST CONTENT/);assert.equal(result.headers.get("Cache-Control"),"private, no-store");
 assert.equal(containmentPage(req("/api/security"),state),null);
 assert.equal(containmentPage(req("/"),{locked:false}),null);
});
