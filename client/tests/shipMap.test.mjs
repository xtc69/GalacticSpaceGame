import assert from "node:assert/strict";
import test from "node:test";
import { getGalaxyIndexViewport, getShipMapRoute, getShipProgress, getShipViewTransition, getTravelRemainingSeconds, formatTravelRemaining } from "../src/components/shipMap.ts";
import { mapPosition } from "../src/components/mapViewport.ts";

const systems = [{ id: 1, x: 10, y: 20 }, { id: 2, x: 80, y: 70 }];
const planets = [{ id: 1, x: 20, y: 30 }, { id: 2, x: 75, y: 60 }];
const movement = {
  destinationGalaxyId: 1, destinationPlanetNumber: 2,
  elapsedGameSeconds: 20, durationGameSeconds: 100, timeMultiplier: 3, sampledAt: 1000,
};
const ship = { locationGalaxyId: 1, locationPlanetNumber: 1, status: "moving", movement };

test("own ships follow their planet route only in the correct system", () => {
  assert.deepEqual(getShipMapRoute(ship, 1, systems, planets), { from: planets[0], to: planets[1], movement });
  assert.equal(getShipMapRoute(ship, 2, systems, planets), null);
  assert.equal(getShipMapRoute({ ...ship, movement: null }, 1, systems, planets), null);
  assert.equal(getShipMapRoute({ ...ship, status: "idle", movement: null }, 1, systems, planets).from, planets[0]);
});

test("cross-system travel appears on the galaxy chart, not at a planet", () => {
  const traveling = { ...ship, movement: { ...movement, destinationGalaxyId: 2 } };
  assert.equal(getShipMapRoute(traveling, 1, systems, planets), null);
  assert.equal(getShipMapRoute(traveling, 2, systems, planets), null);
  assert.deepEqual(getShipMapRoute(traveling, null, systems, planets), {
    from: systems[0], to: systems[1], movement: traveling.movement,
  });
});

test("movement uses game speed and waits for server-confirmed arrival", () => {
  assert.equal(getShipProgress(movement, 11000), 0.5);
  assert.equal(getShipProgress(movement, 0), 0.2);
  assert.equal(getShipProgress(movement, 100000), 0.99);
  assert.equal(getShipProgress({ ...movement, durationGameSeconds: 0 }, 1000), 0);
});

test("the galaxy index opens at a spread-out view centered on the selected ship", () => {
  const traveling = { ...ship, movement: { ...movement, destinationGalaxyId: 2 } };
  const view = getGalaxyIndexViewport(traveling, systems, systems[0], 11000);
  assert.equal(view.zoom, 3);
  assert.equal(mapPosition(45, view.zoom, view.x), 50);
  assert.equal(mapPosition(45, view.zoom, view.y), 50);
  assert.equal(mapPosition(46, view.zoom, view.x) - mapPosition(45, view.zoom, view.x), 3);
  const home = getGalaxyIndexViewport(undefined, systems, systems[0], 11000);
  assert.equal(mapPosition(10, home.zoom, home.x), 50);
  assert.equal(mapPosition(20, home.zoom, home.y), 50);
  assert.deepEqual(getGalaxyIndexViewport(undefined, systems, undefined, 11000), { zoom: 1, x: 0, y: 0 });
});

test("travel ETA uses real time, updates with game speed, and waits for confirmation", () => {
  assert.equal(getTravelRemainingSeconds(movement, 1000), 27);
  assert.equal(getTravelRemainingSeconds(movement, 11000), 17);
  assert.equal(getTravelRemainingSeconds(movement, 100000), 0);
  assert.equal(getTravelRemainingSeconds({ ...movement, timeMultiplier: 1 }, 11000), 70);
  assert.equal(formatTravelRemaining(1800), "30:00");
  assert.equal(formatTravelRemaining(3661), "1:01:01");
});

test("view transitions follow only the same ship's confirmed trip", () => {
  const traveling = { ...ship, id: "s1" };
  const arrived = { ...traveling, status: "idle", locationPlanetNumber: 2, movement: null };
  assert.equal(getShipViewTransition(traveling, arrived), "arrival");
  assert.equal(getShipViewTransition(arrived, traveling), "departure");
  assert.equal(getShipViewTransition(traveling, { ...arrived, locationPlanetNumber: 1 }), null);
  assert.equal(getShipViewTransition(traveling, { ...arrived, id: "s2" }), null);
  assert.equal(getShipViewTransition(undefined, arrived), null);
});
