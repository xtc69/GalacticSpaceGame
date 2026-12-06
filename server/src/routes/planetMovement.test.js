import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "planet_movement_test";

const { pool } = await import("../db.js");
const { signToken } = await import("../auth.js");
const { default: router } = await import("./fleet.js");

test("planet movement uses authorized server locations and the selected ship", async (t) => {
  let movement;
  const stoppedMiningTargets = [];
  const ship = {
    id: "owned", status: "idle", speed_rating: 10, fuel: 100, location_planet_id: 1,
    source_galaxy: 1, orbit_x: 10, orbit_y: 20, map_x: 5, map_y: 5,
  };
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      if (sql.includes("FROM game_clock")) return [[{ game_time_at: "2026-01-01 00:00:00" }]];
      if (sql.includes("FROM ships s") && sql.includes("source_galaxy")) {
        return [values[0] === "owned" && values[1] === "player" ? [ship] : []];
      }
      if (sql.includes("FROM planets p JOIN galaxies")) {
        assert.deepEqual(values.slice(2), ["player", "player"]);
        assert.match(sql, /player_surveyed_systems/);
        if (values[0] !== 2 || values[1] !== 3) return [[]];
        return [[{ id: 13, name: "Planet 03", galaxy_id: 2, orbit_x: 40, orbit_y: 30, map_x: 8, map_y: 9 }]];
      }
      if (sql.includes("FROM planets") && sql.includes("owner_player_id")) return [[]];
      if (sql.includes("FROM ships") && sql.includes("location_x")) {
        return [values[0] === "owned" && values[1] === "player"
          ? [{ id: "owned", location_x: 10, location_y: 20, status: "idle", speed_rating: 10, fuel: 100 }]
          : []];
      }
      if (sql.includes("INSERT INTO fleet_movements")) {
        movement = values;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("UPDATE ships")) return [{ affectedRows: 1 }];
      if (sql.includes("DELETE FROM player_mining_targets")) {
        stoppedMiningTargets.push(values);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  const app = express();
  app.use(express.json(), router);
  app.set("io", { to: () => ({ emit() {} }) });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/move/planet`;
  const headers = { Authorization: `Bearer ${signToken({ id: "player", username: "Commander" })}`, "Content-Type": "application/json" };
  const move = (body) => fetch(url, { method: "POST", headers, body: JSON.stringify(body) });

  assert.equal((await move({ shipId: "someone-elses-ship", galaxyId: 2, planetNumber: 3 })).status, 404);
  assert.equal((await move({ shipId: "owned", galaxyId: 3, planetNumber: 3 })).status, 404);
  assert.equal((await move({ shipId: "owned", galaxyId: 4800, planetNumber: 3 })).status, 404);
  assert.equal((await move({ shipId: "owned", galaxyId: 4801, planetNumber: 3 })).status, 400);
  const response = await move({ shipId: "owned", galaxyId: 2, planetNumber: 3, destX: 999 });
  assert.equal(response.status, 200);
  assert.deepEqual(stoppedMiningTargets, [["player", "owned"]]);
  assert.deepEqual(movement.slice(0, 7), ["player", "owned", 40, 30, "Planet 03", 13, 5]);
  assert.equal(movement[9], "2026-01-01 00:00:00");
  assert.equal(movement[10], 5);
  const slow = await move({ shipId: "owned", galaxyId: 2, planetNumber: 3, speed: "slow" });
  assert.equal(slow.status, 200);
  assert.equal(movement[7], 2);
  assert.equal(movement[10], 3);
  const genericMove = await fetch(`http://127.0.0.1:${server.address().port}/move`, {
    method: "POST",
    headers,
    body: JSON.stringify({ shipId: "owned", destX: 30, destY: 40, destName: "Survey point" }),
  });
  assert.equal(genericMove.status, 200);
  assert.deepEqual(stoppedMiningTargets[2], ["player", "owned"]);
  ship.fuel = 2;
  assert.equal((await move({ shipId: "owned", galaxyId: 2, planetNumber: 3, speed: "slow" })).status, 409);
  assert.equal((await move({ shipId: "owned", galaxyId: 2, planetNumber: 3, speed: "invalid" })).status, 400);
  ship.status = "moving";
  assert.equal((await move({ shipId: "owned", galaxyId: 2, planetNumber: 3 })).status, 409);
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
  const nearby = await fetch(`http://127.0.0.1:${server.address().port}/nearby`, { headers });
  assert.equal(nearby.status, 503);
  assert.match((await nearby.json()).error, /alliances or groups/);
});
