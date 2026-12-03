import test from "node:test";
import assert from "node:assert/strict";
import { createPresence } from "./presence.js";

test("presence counts unique accounts across connections and disconnects", () => {
  const presence = createPresence();
  assert.equal(presence.connect("alice"), 1);
  assert.equal(presence.connect("alice"), 1);
  assert.equal(presence.connect("bob"), 2);
  assert.equal(presence.disconnect("alice"), 2);
  assert.equal(presence.disconnect("alice"), 1);
  assert.equal(presence.disconnect("bob"), 0);
  assert.equal(presence.count, 0);
  assert.throws(() => presence.disconnect("alice"), /unknown player/);
});
