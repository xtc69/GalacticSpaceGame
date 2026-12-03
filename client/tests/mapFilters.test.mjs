import assert from "node:assert/strict";
import test from "node:test";
import { filterMapGalaxies, filterMapPlanets, filterMiningRocks, unexploredMapGalaxies } from "../src/components/mapFilters.ts";

test("system filters show only explored systems and match planet filters on the same planet", () => {
  const galaxies = [
    { id: 1, name: "Home", controlled: true },
    { id: 2, name: "Foundry", controlled: false },
    { id: 3, name: "Unknown details", controlled: false },
    { id: 4, name: "Unexplored", controlled: false },
  ];
  const discovered = new Set([1, 2, 3]);
  assert.deepEqual(unexploredMapGalaxies(galaxies, discovered).map(({ id }) => id), [4]);
  assert.deepEqual(unexploredMapGalaxies(galaxies, new Set()).map(({ id }) => id), [2, 3, 4]);
  const surveys = new Map([
    [1, { type: "mining", planets: [{ name: "Home", resource: "Titanium", type: "mining", securityTier: "safe" }] }],
    [2, { type: "forge", planets: [
      { name: "Crystal", resource: "Crystals", type: "archive", securityTier: "medium" },
      { name: "Titan", resource: "Titanium", type: "mining", securityTier: "safe" },
    ] }],
  ]);
  const run = (type, ore, planet = "all", security = "all", search = "", explored = true) =>
    filterMapGalaxies(galaxies, discovered, surveys, explored, type, ore, planet, security, search).map(({ id }) => id);
  assert.deepEqual(run("all", "all"), [1, 2, 3]);
  assert.deepEqual(run("all", "Crystals"), [2]);
  assert.deepEqual(run("mining", "Titanium"), [1]);
  assert.deepEqual(run("forge", "Crystals"), [2]);
  assert.deepEqual(run("all", "Crystals", "mining"), []);
  assert.deepEqual(run("all", "Crystals", "archive", "medium"), [2]);
  assert.deepEqual(run("all", "all", "all", "all", "found"), [2]);
  assert.deepEqual(run("all", "all", "all", "all", "", false), []);
});

test("planet and mining filters combine without revealing unknown types", () => {
  const planets = [
    { id: 1, name: "A", resource: "Titanium", type: "mining", securityTier: "safe" },
    { id: 2, name: "B", resource: "Crystals", type: "mining", securityTier: "hardcore" },
    { id: 3, name: "C", resource: "Titanium", type: "forge", securityTier: "safe" },
    { id: 4, name: "D", resource: "Unavailable", type: "unknown", securityTier: "unknown" },
  ];
  assert.deepEqual(filterMapPlanets(planets, "Titanium", "mining", "safe", "").map(({ id }) => id), [1]);
  assert.deepEqual(filterMapPlanets(planets, "all", "mining", "hardcore", "").map(({ id }) => id), [2]);
  assert.deepEqual(filterMapPlanets(planets, "all", "all", "safe", "").map(({ id }) => id), [1, 3]);
  assert.deepEqual(filterMapPlanets(planets, "Crystals", "forge", "all", ""), []);
  assert.deepEqual(filterMapPlanets(planets, "all", "all", "all", ""), planets);
  assert.deepEqual(filterMapPlanets(planets, "all", "all", "all", "b").map(({ id }) => id), [2]);
  const rocks = [{ resource: "Titanium" }, { resource: "Crystals" }, { resource: "Titanium" }];
  assert.deepEqual(filterMiningRocks(rocks, "Titanium"), [rocks[0], rocks[2]]);
  assert.deepEqual(filterMiningRocks(rocks, "Helium-3"), []);
});
