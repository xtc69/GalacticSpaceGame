import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("planet details show account-wide mining totals and report unavailable data", async (t) => {
  const previousHTMLElement = globalThis.HTMLElement;
  const previousWindow = globalThis.window;
  globalThis.HTMLElement = class HTMLElement {};
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  t.after(() => {
    if (previousHTMLElement === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = previousHTMLElement;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { PlanetCommandPanel } = await server.ssrLoadModule("/src/components/PlanetCommandPanel.tsx");
  const props = {
    planet: {
      id: 1, name: "Test planet", type: "mining", resource: "Titanium",
      resourceRarity: "common", level: 1, zoneLevel: 1, activity: "PvE",
      environment: "Terra", weather: "Clear", systemLevel: 1,
      securityTier: "safe", population: 100, buildingSlots: 4, oreReserve: 50,
    },
    miningStatus: { resourceSummary: [
      { resource: "Titanium", totalMined: 1234, orePerCycle: 2 },
      { resource: "Helium-3", totalMined: 5, orePerCycle: 0 },
    ] },
    miningStatusError: null,
    ships: [],
    selectedShipId: null,
    windowLayout: { left: 2, top: 2, width: 60, height: 60, opacity: 100 },
    onClose() {}, onOpenMiningView() {}, onScanThreats() {}, onFleetUpdated() {},
    onBuildingsUpdated() {}, onWindowLayoutChange() {}, onTogglePin() {},
  };
  const render = (overrides = {}) => renderToStaticMarkup(React.createElement(PlanetCommandPanel, { ...props, ...overrides }));
  const html = render();
  assert.match(html, /aria-label="Planet operation sections"/);
  assert.match(html, /aria-pressed="true">Overview<\/button>/);
  assert.match(html, /aria-label="Overview content"/);
  assert.match(html, /aria-label="Planet building slots" hidden=""/);
  assert.match(html, /aria-label="Mining operation" hidden=""/);
  assert.match(html, /aria-label="Threat scan" hidden=""/);
  assert.match(html, /width:min\(900px/);
  assert.match(html, /height:min\(680px/);
  for (const section of ["Planet overview", "Planet building slots", "Mining operation", "Threat scan"]) {
    assert.match(html, new RegExp(`aria-label="${section}"`));
  }
  const resized = render({ windowLayout: { left: 10, top: 10, width: 70, height: 75, opacity: 80 } });
  assert.match(resized, /width:min\(70%, 90%\)/);
  assert.match(resized, /height:min\(75%, 90%\)/);
  assert.match(html, /Mining totals · all planets/);
  assert.match(html, /Titanium<\/span><strong>1,234 mined · \+2\/10s/);
  assert.match(html, /Helium-3<\/span><strong>5 mined · \+0\/10s/);
  assert.match(render({ miningStatus: { resourceSummary: [] } }), /No mined resources/);
  assert.match(render({ miningStatus: null }), /Loading mining totals/);
  assert.match(render({ miningStatus: null, miningStatusError: "Mining status unavailable." }), /Mining status unavailable/);
});
