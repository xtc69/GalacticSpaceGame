import assert from "node:assert/strict";
import test from "node:test";
import { miningCycleMicroseconds, miningCycleSeconds } from "./miningCycle.js";

test("laser level shortens the mining cycle and buffs scale it", () => {
  assert.equal(miningCycleSeconds(), 10);
  assert.equal(miningCycleSeconds({ weaponLevel: 6 }), 6);
  assert.equal(miningCycleSeconds({ weaponLevel: 99 }), 2.8);
  assert.equal(miningCycleSeconds({ weaponLevel: 1, buffMultiplier: 0.5 }), 5);
  assert.equal(miningCycleSeconds({ weaponLevel: 10, buffMultiplier: 0.1 }), 2);
  assert.equal(miningCycleMicroseconds({ weaponLevel: 6 }), 6_000_000);
});

test("titanium cycles take 45 seconds at laser level 1 and scale with laser level", () => {
  assert.equal(miningCycleSeconds({ resource: "Titanium" }), 45);
  assert.equal(miningCycleSeconds({ resource: "Titanium", weaponLevel: 6 }), 27);
  assert.equal(miningCycleSeconds({ resource: "Helium-3" }), 10);
});
