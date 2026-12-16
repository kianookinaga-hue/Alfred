import test from "node:test";
import assert from "node:assert/strict";
import { activeInitiative, INITIATIVE_TTL_MS } from "../cognitive-core.js";

const now = Date.parse("2026-12-15T23:00:00Z");
const initiative = (age, message = "Review today's priorities.") => ({
  message, timestamp: new Date(now - age).toISOString()
});

test("fresh initiative is returned unchanged", () => {
  const item = initiative(3600000);
  assert.equal(activeInitiative(item, now), item);
  assert.deepEqual(activeInitiative(initiative(INITIATIVE_TTL_MS - 1), now), initiative(INITIATIVE_TTL_MS - 1));
});

test("expired suggestions are hidden at the exact expiry boundary", () => {
  assert.equal(activeInitiative(initiative(INITIATIVE_TTL_MS), now), null);
  assert.equal(activeInitiative(initiative(INITIATIVE_TTL_MS + 1), now), null);
});

test("malformed and future-dated suggestions are rejected", () => {
  for (const item of [null, {}, {message:"hi",timestamp:"invalid"}, initiative(-1), initiative(0,"  "), initiative(0,123)]) {
    assert.equal(activeInitiative(item, now), null);
  }
});
