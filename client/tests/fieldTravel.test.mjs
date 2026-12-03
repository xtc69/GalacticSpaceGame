import assert from "node:assert/strict";
import test from "node:test";
import {
  FIELD_MAX_KM, fieldDistanceKm, fieldTravelSeconds, formatDuration, lerpPoint, rockFieldPoint, shipSpeedKmPerSecond,
} from "../src/components/fieldTravel.ts";

test("rock points sit at their real distance from the planet", () => {
  const point = rockFieldPoint(7, 45_000, 1234);
  assert.ok(Math.abs(Math.hypot(point.x, point.y) - 45_000) < 1e-6);
  assert.deepEqual(rockFieldPoint(7, 45_000, 1234), point);
});

test("travel time is real distance over speed scaled by the game multiplier", () => {
  assert.equal(shipSpeedKmPerSecond(10, 3), 300);
  assert.equal(fieldTravelSeconds(FIELD_MAX_KM, 10, 3), 300);
  assert.equal(fieldTravelSeconds(FIELD_MAX_KM, 10, 1), 900);
  assert.equal(fieldDistanceKm({ x: 0, y: 0 }, { x: 3000, y: 4000 }), 5000);
});

test("ship interpolation clamps and durations format", () => {
  assert.deepEqual(lerpPoint({ x: 0, y: 0 }, { x: 10, y: 20 }, 2), { x: 10, y: 20 });
  assert.equal(formatDuration(75.2), "1m 16s");
});
