import test from "node:test";
import assert from "node:assert/strict";
import {productionRelease,messagesEnabled,messagesOrigin} from "../release-policy.mjs";
test("production feature flag is specific and never adds test service capability",()=>{
 const prod={ALFRED_PRODUCTION_RELEASE:"v44.1"},isolated={BATCOMPUTER_CORE:{}},legacy={};
 assert.equal(productionRelease(prod),true);assert.equal(messagesEnabled(prod),true);assert.equal(messagesOrigin(prod),"https://alfred.kianookinaga.workers.dev");assert.equal(prod.BATCOMPUTER_CORE,undefined);
 assert.equal(productionRelease(isolated),false);assert.equal(messagesEnabled(isolated),true);assert.equal(messagesOrigin(isolated),"https://alfred-2-test.kianookinaga.workers.dev");
 assert.equal(messagesEnabled(legacy),false);assert.equal(messagesEnabled({ALFRED_PRODUCTION_RELEASE:"true"}),false);
 assert.equal(productionRelease({...prod,...isolated}),false);
});
