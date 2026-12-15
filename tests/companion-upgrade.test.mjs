import test from "node:test";
import assert from "node:assert/strict";
import { isWebQuery } from "../conversation-model.js";
import { think, BATCOMPUTER_PERSONA } from "../brain.js";
import { cognitiveCycle } from "../cognitive-core.js";

test("Alfred distinguishes personal conversation from public research", () => {
  for (const input of ["I'm feeling stressed today", "Alfred, I had a rough day today", "What should I do tonight?", "How much do you care?", "Show my tasks today"]) {
    assert.equal(isWebQuery(input), false, input);
  }
  for (const input of ["What's the weather today?", "Alfred, search the web for today's headlines", "How much does a laptop cost?", "What's happening in Honolulu right now?"]) {
    assert.equal(isWebQuery(input), true, input);
  }
});

function fakeMemory(initial) {
  const data = new Map(Object.entries(initial));
  return { data, async get(key) { return data.get(key) ?? null; },
    async put(key,value) { data.set(key,JSON.parse(value)); } };
}

test("brain uses shared history and persists new turns without erasing legacy history", async () => {
  const shared = [{role:"user",content:"I prefer quiet mornings"},{role:"assistant",content:"Understood."}];
  const legacy = [{role:"user",content:"Old legacy entry"}];
  const MEMORY = fakeMemory({"alfred-unified-history":shared,"alfred-conversations":legacy});
  let captured;
  const env = { MEMORY, AI:{async run(model, options){captured=options;return {response:"Certainly."};}} };
  const result = await think("Explain your approach",env);
  assert.equal(result.response,"Certainly.");
  assert.equal(captured.max_tokens,600);
  assert.equal(captured.messages[1].content,"I prefer quiet mornings");
  assert.equal(MEMORY.data.get("alfred-unified-history").at(-1).content,"Certainly.");
  assert.deepEqual(MEMORY.data.get("alfred-conversations"),legacy);
  assert.match(BATCOMPUTER_PERSONA,/Never claim an action occurred/);
});

test("scheduled reflection uses shared conversation and avoids repeating model calls", async () => {
  const MEMORY = fakeMemory({"alfred-unified-history":[{role:"user",content:"I am working on a project"}]});
  let calls=0;
  const env={MEMORY,AI:{async run(model,options){calls++;assert.match(options.messages[1].content,/working on a project/);return {response:JSON.stringify({observation:"Offer project organisation",goals:[],initiative:""})};}}};
  const first=await cognitiveCycle(env);
  const second=await cognitiveCycle(env);
  assert.equal(first.success,true);
  assert.equal(second.skipped,true);
  assert.equal(calls,1);
});


test("proactive suggestions expire", async () => {
  const {currentInitiative}=await import("../cognitive-core.js");
  const now=Date.parse("2026-12-15T12:00:00Z");
  const fresh={message:"Review your project notes",timestamp:"2026-12-15T11:00:00Z"};
  assert.deepEqual(currentInitiative({initiative:fresh},now),fresh);
  for(const timestamp of ["2026-12-14T12:00:00Z","invalid","2026-12-16T00:00:00Z"])assert.equal(currentInitiative({initiative:{...fresh,timestamp}},now),null);
  assert.equal(currentInitiative(null,now),null);
});
