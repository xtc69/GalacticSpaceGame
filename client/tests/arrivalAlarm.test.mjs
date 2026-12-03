import assert from "node:assert/strict";
import test from "node:test";
import { updateArrivalAlarm } from "../src/components/arrivalAlarm.ts";

const alarm = {
  movementId: 7, shipId: "ship", shipName: "Pioneer", destinationName: "Haven",
  destinationGalaxyId: 2, destinationPlanetNumber: 3, advanceSeconds: 0, state: "armed",
};
const movement = {
  id: 7, destinationGalaxyId: 2, destinationPlanetNumber: 3,
  elapsedGameSeconds: 20, durationGameSeconds: 120, timeMultiplier: 2, sampledAt: 1000,
};
const ship = { id: "ship", status: "moving", movement, locationGalaxyId: 1, locationPlanetNumber: 1 };

test("arrival alarms wait for server confirmation and distinguish cancellation", () => {
  assert.equal(updateArrivalAlarm(alarm, ship, 100000).state, "armed");
  assert.equal(updateArrivalAlarm(alarm, { ...ship, status: "idle", movement: null, locationGalaxyId: 2, locationPlanetNumber: 3 }, 100000).state, "ringing");
  assert.equal(updateArrivalAlarm(alarm, { ...ship, status: "idle", movement: null }, 100000).state, "cancelled");
  assert.equal(updateArrivalAlarm(alarm, { ...ship, movement: { ...movement, id: 8 } }, 100000).state, "cancelled");
  assert.equal(updateArrivalAlarm(alarm, { ...ship, movement: null }, 100000).state, "armed");
  assert.equal(updateArrivalAlarm(alarm, { ...ship, movement: { ...movement, id: undefined } }, 100000).state, "armed");
  assert.equal(updateArrivalAlarm(alarm, undefined, 100000).state, "cancelled");
});

test("advance warnings follow live game time and ring only once", () => {
  const warning = { ...alarm, advanceSeconds: 30 };
  assert.equal(updateArrivalAlarm(warning, ship, 1000).state, "armed");
  const faster = { ...ship, movement: { ...movement, timeMultiplier: 4 } };
  const ringing = updateArrivalAlarm(warning, faster, 1000);
  assert.equal(ringing.state, "ringing");
  assert.equal(updateArrivalAlarm(ringing, faster, 5000), ringing);
});
