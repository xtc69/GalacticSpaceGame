import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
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

test("the arrival alarm is part of the server status bar", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { AuthProvider } = await server.ssrLoadModule("/src/context/AuthContext.tsx");
  const { TopNav } = await server.ssrLoadModule("/src/components/TopNav.tsx");
  const { ArrivalAlarmWidget } = await server.ssrLoadModule("/src/components/ArrivalAlarmWidget.tsx");
  const alarmClock = React.createElement(ArrivalAlarmWidget, { playerId: "test", ships: [], fleetLoaded: true });
  const html = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(TopNav, {
    activeTab: "Fleet", inventoryOpen: false, variant: "sidebar", showMapCommands: true,
    onTabChange() {}, onInventory() {}, onSettings() {}, arrivalAlarm: alarmClock,
  })));
  assert.match(html, /class="topnav__status-bar"><div class="topnav__simulation"/);
  assert.match(html, /<\/div><div class="topnav__arrival-alarm"><aside class="arrival-clock"/);
  assert.match(html, /aria-label="Arrival alarms, [^"]+" aria-expanded="false" aria-controls="arrival-alarm-panel"/);
  assert.match(html, /<span>SEASON<\/span><strong>--<\/strong>/);
  assert.doesNotMatch(html, /REAL-WORLD SEASON/);
});
