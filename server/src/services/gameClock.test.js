import assert from "node:assert/strict";
import test from "node:test";
import { createGameClock } from "./gameClock.js";

test("game clock accumulates elapsed time at each speed and resets", () => {
  let now = 0;
  const clock = createGameClock(3, () => now);
  now = 100_000;
  assert.equal(clock.getElapsedMs(), 300_000);
  clock.setMultiplier(10);
  now = 160_000;
  assert.equal(clock.getElapsedMs(), 900_000);
  clock.setMultiplier(1);
  now = 160_001;
  assert.equal(clock.getElapsedMs(), 900_001);
  clock.reset();
  assert.equal(clock.getElapsedMs(), 0);
  now += 1_000;
  assert.equal(clock.getElapsedMs(), 1_000);
});
