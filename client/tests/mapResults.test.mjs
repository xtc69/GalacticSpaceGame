import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("one map window contains filters and only explored results", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { MapResults } = await server.ssrLoadModule("/src/components/MapResults.tsx");
  const props = {
    galaxy: null,
    galaxies: [{ id: 2, name: "Secret", controlled: false }, { id: 1, name: "Home", controlled: true }],
    planets: [],
    discoveredIds: new Set([1]),
    surveys: new Map([[1, { type: "forge", planets: [{ resource: "Titanium" }] }]]),
    selectedPlanetId: null,
    onGalaxy() {},
    onPlanet() {},
    children: React.createElement("label", null, "Filter mineral", React.createElement("select", null)),
  };
  const render = (overrides = {}) => renderToStaticMarkup(React.createElement(MapResults, { ...props, ...overrides }));
  const systems = render();
  assert.match(systems, /Map filters &amp; results/);
  assert.match(systems, /Filter mineral/);
  assert.doesNotMatch(systems, /Unexplored signal 2/);
  assert.match(systems, /Forge · Titanium/);
  assert.doesNotMatch(systems, /Secret/);
  const planets = render({
    galaxy: props.galaxies[1],
    planets: [{ id: 1, name: "Homeworld", type: "mining", resource: "Titanium", securityTier: "safe" }],
    selectedPlanetId: 1,
  });
  assert.match(planets, /Planets/);
  assert.match(planets, /aria-pressed="true"/);
  assert.match(planets, /Mining · Titanium · safe/);
  assert.match(render({ galaxy: props.galaxies[1] }), /No results match the current filters/);
});

test("the galaxy chart renders anonymous signals according to each account's discoveries", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { GalaxyMap } = await server.ssrLoadModule("/src/components/GalaxyMap.tsx");
  const { createGalaxies } = await server.ssrLoadModule("/src/components/galaxyData.ts");
  const galaxies = createGalaxies(null, "Summer", true);
  const props = {
    ships: [], selectedShipId: null, homePlanet: null, token: null,
    discoveredGalaxyIds: [1], surveyedGalaxyIds: [], commandDeckHost: null,
    isActive: true, hotbarOrder: [], showGalaxyIndexRequest: 0, mineHotbarRequest: 0,
  };
  const render = (discoveredGalaxyIds) => renderToStaticMarkup(React.createElement(GalaxyMap, { ...props, discoveredGalaxyIds }));
  const first = render([1]);
  assert.doesNotMatch(first, /Farming/);
  assert.equal((first.match(/class="galaxy-map__signal"/g) ?? []).length, 4799);
  assert.match(first, /aria-label="Map navigation"/);
  assert.match(first, /aria-current="page">Galaxy<\/button>/);
  assert.match(first, /<button type="button" disabled="">Star system<\/button>/);
  assert.match(first, /<button type="button" disabled="">Planet<\/button>/);
  assert.match(first, /<button type="button" disabled="">Mines<\/button>/);
  assert.match(first, /Unexplored signals/);
  assert.ok(first.includes(galaxies[0].name));
  assert.ok(!first.includes(galaxies[1].name));
  const second = render([2]);
  assert.ok(!second.includes(galaxies[0].name));
  assert.ok(second.includes(galaxies[1].name));
});
