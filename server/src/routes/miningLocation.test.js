import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "mining_location_test";
process.env.GAME_TIME_MULTIPLIER = "1";

const { pool } = await import("../db.js");
const { signToken } = await import("../auth.js");
const { default: router } = await import("./game.js");

test("local contacts use the authenticated ship's planet and omit unrelated locations", async (t) => {
  const queries = [];
  let scanned = false;
  let target = null;
  let targetOwner = null;
  const ships = {
    home: { id: "home", status: "docked", locationName: "Planet 01", planetId: 12, planet_id: 12, resource: "Titanium", ore_reserve: 100, mining_tool: "laser_cutter", miningTool: "laser_cutter", planetName: "Planet 01", galaxyName: "Home" },
    traveling: { status: "moving", locationName: "Planet 01", planetId: 12 },
    field: { status: "idle", locationName: "Unknown field", planetId: null },
  };
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      queries.push({ sql, values });
      if (sql.includes("FROM game_clock")) return [[{ game_time_at: "2026-01-01 00:00:00" }]];
      if (sql.includes("SELECT s.id, s.status, s.mining_tool")) {
        return [values[1] === "player" && ships[values[0]] ? [ships[values[0]]] : []];
      }
      if (sql.includes("FROM ships s") && sql.includes("WHERE s.id = ?")) {
        return [values[1] === "player" && ships[values[0]] ? [ships[values[0]]] : []];
      }
      if (sql.includes("SELECT DISTINCT p.username")) {
        assert.deepEqual(values, ["player", 12, "player"]);
        assert.match(sql, /s\.location_planet_id = \?/);
        assert.match(sql, /s\.player_id = \?/);
        assert.match(sql, /s\.status IN \('docked', 'idle'\)/);
        return [[{ username: "Commander", isSelf: 1 }]];
      }
      if (sql.includes("SELECT id, resource, ore_reserve FROM planets")) {
        return [[{ id: 12, resource: "Titanium", ore_reserve: 100 }]];
      }
      if (sql.includes("SELECT slot_index, ore_remaining FROM planet_rocks")) {
        return [Array.from({ length: 21 }, (_, slot_index) => ({ slot_index, ore_remaining: 1 }))];
      }
      if (sql.includes("INSERT IGNORE INTO planet_rock_scans")) {
        scanned = true;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("SELECT 1 FROM planet_rock_scans")) return [scanned ? [{}] : []];
      if (sql.includes("JOIN planet_rock_scans scan")) {
        if (!scanned) return [[]];
        if (values[1] === 20) return [[{ id: 20, resource: "Crystals", ore_remaining: 10, distance_ly: 20 }]];
        if (values[1] === 10) return [[{ id: 10, resource: "Titanium", ore_remaining: 10, distance_ly: 20 }]];
        return [[]];
      }
      if (sql.includes("SELECT r.id, r.slot_index AS slotIndex")) {
        return [[
          { id: 10, slotIndex: 4, resource: "Titanium", distanceLy: 20, oreRemaining: 10, selected: target === 10 ? 1 : 0, cycleElapsedMicroseconds: target === 10 ? 3_500_000 : null },
          { id: 11, slotIndex: 0, resource: "Titanium", distanceLy: 25, oreRemaining: 8, selected: 0, cycleElapsedMicroseconds: null },
          { id: 12, slotIndex: 2, resource: "Titanium", distanceLy: 30, oreRemaining: 5, selected: 0, cycleElapsedMicroseconds: null },
        ]];
      }
      if (sql.includes("SELECT player_id FROM player_mining_targets WHERE rock_id")) {
        return [target === values[0] ? [{ player_id: targetOwner }] : []];
      }
      if (sql.includes("SELECT player_id FROM player_mining_targets WHERE player_id")) {
        return [targetOwner === values[0] ? [{ player_id: targetOwner }] : []];
      }
      if (sql.includes("INSERT INTO planet_mining")) return [{ affectedRows: 1 }];
      if (sql.includes("INSERT INTO player_mining_targets")) {
        targetOwner = values[0];
        target = values[2];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("UPDATE player_mining_targets SET ship_id")) {
        targetOwner = values[2];
        target = values[1];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("SELECT id FROM ships")) return [values[0] === "home" && values[1] === "player" ? [{ id: "home" }] : []];
      if (sql.includes("DELETE FROM player_mining_targets")) {
        target = null;
        targetOwner = null;
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/mining/location`;
  const headers = { Authorization: `Bearer ${signToken({ id: "player", username: "Commander" })}` };

  const home = await fetch(`${base}/home`, { headers });
  assert.equal(home.status, 200);
  assert.deepEqual(await home.json(), {
    location: { name: "Planet 01", galaxyName: "Home", kind: "planet" },
    players: [{ username: "Commander", isSelf: true }],
    scanned: false,
    timeMultiplier: 1,
    rocks: [],
    miningCycle: null,
  });
  const contactQueries = queries.filter(({ sql }) => sql.includes("SELECT DISTINCT p.username")).length;

  const traveling = await fetch(`${base}/traveling`, { headers });
  assert.equal((await traveling.json()).location, null);
  const field = await fetch(`${base}/field`, { headers });
  assert.deepEqual((await field.json()).players, []);
  assert.equal(queries.filter(({ sql }) => sql.includes("SELECT DISTINCT p.username")).length, contactQueries);

  const foreign = await fetch(`${base}/someone-elses-ship`, { headers });
  assert.equal(foreign.status, 404);
  assert.equal((await fetch(`${base}/home`)).status, 401);
  const jsonHeaders = { ...headers, "Content-Type": "application/json" };
  const choose = (rockId) => fetch(`${base}/home/target`, {
    method: "PUT", headers: jsonHeaders, body: JSON.stringify({ rockId }),
  });
  assert.equal((await choose(10)).status, 404);
  assert.equal((await fetch(`${base}/home/scan`, { method: "POST", headers })).status, 200);
  assert.equal((await choose(20)).status, 403);
  assert.equal((await choose(10)).status, 200);
  const scannedStatus = await (await fetch(`${base}/home`, { headers })).json();
  assert.equal(scannedStatus.scanned, true);
  assert.deepEqual(scannedStatus.miningCycle, {
    rockId: 10, elapsedGameSeconds: 3.5, cycleSeconds: 45, laserLevel: 1, timeMultiplier: 1,
  });
  targetOwner = "another-player";
  const occupied = await choose(10);
  assert.equal(occupied.status, 409);
  assert.deepEqual(await occupied.json(), { error: "This rock is currently unavailable" });
  targetOwner = "player";
  assert.deepEqual(scannedStatus.rocks, [{
    id: 10, fieldId: 2, fieldSlot: 1, resource: "Titanium", distanceKm: 20000, oreRemaining: 10, selected: true, canMine: true,
  }, {
    id: 11, fieldId: 1, fieldSlot: 0, resource: "Titanium", distanceKm: 25000, oreRemaining: 8, selected: false, canMine: true,
  }, {
    id: 12, fieldId: 3, fieldSlot: 0, resource: "Titanium", distanceKm: 30000, oreRemaining: 5, selected: false, canMine: true,
  }]);
  assert.equal((await fetch(`${base}/home/target`, { method: "DELETE", headers })).status, 200);
  assert.equal(target, null);
  assert.equal((await (await fetch(`${base}/home`, { headers })).json()).miningCycle, null);
});
