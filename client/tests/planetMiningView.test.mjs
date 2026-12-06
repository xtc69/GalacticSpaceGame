import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("the mining field lists scanned rocks only when the ship is at the planet", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { PlanetMiningView } = await server.ssrLoadModule("/src/components/PlanetMiningView.tsx");
  const props = {
    planet: { id: 1, name: "Test planet" },
    galaxyId: 1,
    galaxyName: "Test system",
    ship: { id: "s1", name: "Miner", miningTool: "laser_cutter" },
    shipAtPlanet: true,
    departing: false,
    location: {
      location: { kind: "planet", name: "Test planet", galaxyName: "Test system" },
      players: [],
      scanned: true,
      miningCycle: null,
      rocks: [
        { id: 11, fieldId: 2, resource: "Helium-3", distanceKm: 30000, oreRemaining: 4, selected: true },
        { id: 10, fieldId: 1, resource: "Titanium", distanceKm: 20000, oreRemaining: 8, selected: false },
        { id: 12, fieldId: 1, resource: "Titanium", distanceKm: 25000, oreRemaining: 5, selected: false },
        { id: 13, fieldId: 3, resource: "Crystals", distanceKm: 40000, oreRemaining: 5, selected: false },
        { id: 14, fieldId: 3, resource: "Dark matter", distanceKm: 50000, oreRemaining: 5, selected: false },
      ],
    },
    error: null,
    working: false,
    controlsEnabled: true,
    onScan() {},
    onFocusRock() {},
    onMine() {},
    async onStop() { return true; },
    onOperations() {},
  };
  const render = (overrides = {}) => renderToStaticMarkup(React.createElement(PlanetMiningView, { ...props, ...overrides }));
  const html = render();
  assert.match(html, /aria-label="Planet mining fields"/);
  assert.match(html, /Laser idle/);
  assert.match(html, /Filter rocks by mineral/);
  assert.match(html, /All minerals/);
  assert.match(html, /Titanium · Rock 10/);
  assert.match(html, /Helium-3 · Rock 11 · Mining/);
  assert.ok(html.indexOf("Titanium · Rock 10") < html.indexOf("Helium-3 · Rock 11"));
  assert.match(html, /class="planet-site__rock planet-site__ore-color" data-resource="Titanium" style="left:[^"]+;top:[^"]+"[^>]*><span class="planet-site__rock-visual" aria-hidden="true" style="animation-delay:0s"><\/span><\/button>/);
  assert.match(html, /class="planet-site__rock-visual" aria-hidden="true" style="animation-delay:-0\.7s"/);
  assert.equal((html.match(/class="planet-site__rock planet-site__ore-color" data-resource="Titanium"/g) ?? []).length, 2);
  for (const resource of ["Titanium", "Helium-3", "Crystals", "Dark matter"]) {
    assert.match(html, new RegExp(`data-resource="${resource}"`));
  }
  assert.doesNotMatch(render({ shipAtPlanet: false }), /aria-label="Overview"/);
  assert.doesNotMatch(render({ shipAtPlanet: false }), /class="planet-site__rock /);
  assert.doesNotMatch(render({ location: { ...props.location, scanned: false } }), /aria-label="Titanium rock/);
  assert.match(render({ location: { ...props.location, rocks: [] } }), /No rocks are currently available/);

  const miningCycle = {
    rockId: 11,
    elapsedGameSeconds: 3,
    cycleSeconds: 45,
    timeMultiplier: 1,
  };
  assert.match(render({ location: { ...props.location, miningCycle } }), /aria-label="Mining timer"/);
  assert.match(render({ location: { ...props.location, miningCycle } }), /Laser active · Rock 11/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle },
    ship: { ...props.ship, miningTool: null },
  }), /aria-label="Mining timer"/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle, location: { kind: "planet", name: "Other planet", galaxyName: "Test system" } },
  }), /aria-label="Mining timer"/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle, location: { kind: "planet", name: "Test planet", galaxyName: "Other system" } },
  }), /aria-label="Mining timer"/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle },
    shipAtPlanet: false,
  }), /aria-label="Mining timer"/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle },
    departing: true,
  }), /aria-label="Mining timer"/);
  assert.doesNotMatch(render({
    location: { ...props.location, miningCycle, rocks: props.location.rocks.map((rock) => ({ ...rock, selected: false })) },
  }), /aria-label="Mining timer"/);
});

test("mining snapshots are scoped to the visible ship, location, and account", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { currentMiningSnapshot } = await server.ssrLoadModule("/src/components/mapFilters.ts");
  const snapshot = { key: "ship:planet:idle", token: "account-a", location: {}, sampledAt: 1 };
  assert.equal(currentMiningSnapshot(snapshot, snapshot.key, "account-a", true), snapshot);
  assert.equal(currentMiningSnapshot(snapshot, snapshot.key, "account-b", true), null);
  assert.equal(currentMiningSnapshot(snapshot, snapshot.key, null, true), null);
  assert.equal(currentMiningSnapshot(snapshot, "ship:other-planet:idle", "account-a", true), null);
  assert.equal(currentMiningSnapshot(snapshot, "other-ship:planet:idle", "account-a", true), null);
  assert.equal(currentMiningSnapshot(snapshot, "ship:planet:moving", "account-a", true), null);
  assert.equal(currentMiningSnapshot(snapshot, snapshot.key, "account-a", false), null);
});
