import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { mineSelectedRocks } from "../services/miningRocks.js";

test("scan, shared targeting, and extraction use the same persistent planet reserve", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  process.env.GAME_TIME_MULTIPLIER = "1";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./game.js");
  const connection = await pool.getConnection();
  try {
    const tables = [
      `CREATE TEMPORARY TABLE galaxies (id INT PRIMARY KEY, name VARCHAR(32))`,
      `CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, galaxy_id INT, planet_number INT, name VARCHAR(40), resource VARCHAR(32), ore_reserve BIGINT UNSIGNED)`,
      `CREATE TEMPORARY TABLE players (id VARCHAR(36) PRIMARY KEY, username VARCHAR(255), experience_points BIGINT UNSIGNED, level INT)`,
      `CREATE TEMPORARY TABLE ships (id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), location_name VARCHAR(255), location_planet_id INT, status VARCHAR(16), mining_tool VARCHAR(32), design_id VARCHAR(36) NULL)`,
      `CREATE TEMPORARY TABLE ship_designs (id VARCHAR(36) PRIMARY KEY, weapon_level TINYINT)`,
      `CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY, game_time_at DATETIME(3))`,
      `CREATE TEMPORARY TABLE planet_mining (planet_id INT, player_id VARCHAR(36), workers_available INT DEFAULT 25, workers_assigned INT DEFAULT 0, ore_mined BIGINT UNSIGNED DEFAULT 0, last_cycle_at DATETIME(3), PRIMARY KEY (planet_id, player_id))`,
      `CREATE TEMPORARY TABLE planet_rocks (id INT AUTO_INCREMENT PRIMARY KEY, planet_id INT, slot_index TINYINT, resource VARCHAR(32), distance_ly DECIMAL(5,2), ore_remaining BIGINT UNSIGNED, respawn_at DATETIME(3), UNIQUE KEY (planet_id, slot_index))`,
      `CREATE TEMPORARY TABLE planet_rock_scans (planet_id INT, player_id VARCHAR(36), scanned_at DATETIME(3), PRIMARY KEY (planet_id, player_id))`,
      `CREATE TEMPORARY TABLE player_mining_targets (player_id VARCHAR(36) PRIMARY KEY, ship_id VARCHAR(36), rock_id INT, UNIQUE KEY (rock_id))`,
      `CREATE TEMPORARY TABLE player_resources (player_id VARCHAR(36), resource VARCHAR(100), amount BIGINT UNSIGNED, PRIMARY KEY (player_id, resource))`,
      `CREATE TEMPORARY TABLE economy_events (player_id VARCHAR(36), resource_type VARCHAR(100), amount BIGINT UNSIGNED, event_type VARCHAR(32))`,
    ];
    for (const sql of tables) await connection.execute(sql);
    await connection.execute("INSERT INTO galaxies VALUES (1, 'Home')");
    await connection.execute("INSERT INTO planets VALUES (1, 1, 1, 'Planet 01', 'Titanium', 100)");
    await connection.execute("INSERT INTO players VALUES ('a', 'Alice', 0, 1), ('b', 'Bob', 0, 1)");
    await connection.execute("INSERT INTO ships VALUES ('s1', 'a', 'Planet 01', 1, 'idle', 'laser_cutter'), ('s2', 'b', 'Planet 01', 1, 'idle', 'laser_cutter'), ('s3', 'a', 'Planet 01', 1, 'idle', 'laser_cutter')");
    await connection.execute("INSERT INTO game_clock VALUES (1, '2026-01-01 00:00:00')");
    const shared = {
      execute: (...args) => connection.execute(...args),
      beginTransaction: () => connection.beginTransaction(),
      commit: () => connection.commit(),
      rollback: () => connection.rollback(),
      release() {},
    };
    t.mock.method(pool, "getConnection", async () => shared);
    const app = express();
    app.use(express.json(), router);
    app.set("io", { to: () => ({ emit() {} }) });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    const base = `http://127.0.0.1:${server.address().port}/mining/location`;
    const headers = (id) => ({
      Authorization: `Bearer ${signToken({ id, username: id })}`, "Content-Type": "application/json",
    });
    const get = async (ship, player) => (await fetch(`${base}/${ship}`, { headers: headers(player) })).json();
    const post = (path, player, method, data) => fetch(`${base}/${path}`, {
      method, headers: headers(player), ...(data ? { body: JSON.stringify(data) } : {}),
    });

    const initial = await get("s1", "a");
    assert.equal(initial.scanned, false);
    assert.deepEqual(initial.players, [{ username: "Alice", isSelf: true }]);
    assert.equal((await post("s1/scan", "a", "POST")).status, 200);
    const scanA = await get("s1", "a");
    assert.equal(scanA.scanned, true);
    assert.ok(scanA.rocks.length >= 9 && scanA.rocks.length <= 21);
    for (const fieldId of [1, 2, 3]) {
      const count = scanA.rocks.filter((entry) => entry.fieldId === fieldId).length;
      assert.ok(count >= 3 && count <= 7);
    }
    assert.ok(scanA.rocks.every((rock) => rock.resource === "Titanium" && rock.distanceKm <= 90000));
    assert.equal((await get("s2", "b")).scanned, false);
    assert.equal((await post("s2/target", "b", "PUT", { rockId: scanA.rocks[0].id })).status, 404);
    assert.equal((await post("s2/scan", "b", "POST")).status, 200);
    const scanB = await get("s2", "b");
    assert.deepEqual(scanB.rocks.map((rock) => rock.id), scanA.rocks.map((rock) => rock.id));
    const rock = scanA.rocks[0];
    assert.equal((await post("s1/target", "a", "PUT", { rockId: rock.id })).status, 200);
    assert.equal((await post("s2/target", "b", "PUT", { rockId: rock.id })).status, 409);
    assert.equal((await get("s1", "a")).rocks.find((entry) => entry.id === rock.id).selected, true);
    await connection.execute("UPDATE game_clock SET game_time_at = '2026-01-01 00:00:05' WHERE id = 1");
    assert.deepEqual((await get("s1", "a")).miningCycle, {
      rockId: rock.id, elapsedGameSeconds: 5, cycleSeconds: 10, timeMultiplier: 1,
    });
    assert.equal((await get("s3", "a")).miningCycle, null);
    await connection.execute("UPDATE ships SET mining_tool = NULL WHERE id = 's1'");
    assert.equal((await get("s1", "a")).miningCycle, null);
    await connection.execute("UPDATE ships SET mining_tool = 'laser_cutter' WHERE id = 's1'");
    await connection.execute("UPDATE game_clock SET game_time_at = '2026-01-01 00:00:20' WHERE id = 1");
    assert.deepEqual((await get("s1", "a")).miningCycle, {
      rockId: rock.id, elapsedGameSeconds: 20, cycleSeconds: 45, timeMultiplier: 1,
    });
    await connection.execute("UPDATE game_clock SET game_time_at = '2026-01-01 00:00:45' WHERE id = 1");
    await connection.beginTransaction();
    await mineSelectedRocks(connection, "2026-01-01 00:00:45");
    await connection.commit();
    const [firstCycle] = await connection.execute("SELECT amount FROM player_resources WHERE player_id = 'a' AND resource = 'Titanium'");
    assert.equal(Number(firstCycle[0].amount), 1);
    assert.equal((await get("s1", "a")).miningCycle.elapsedGameSeconds, 0);
    await connection.beginTransaction();
    await mineSelectedRocks(connection, "2026-01-01 00:10:00");
    await connection.commit();
    const [planet] = await connection.execute("SELECT ore_reserve FROM planets WHERE id = 1");
    const [inventory] = await connection.execute("SELECT SUM(amount) AS total FROM player_resources");
    assert.equal(Number(planet[0].ore_reserve), 100 - rock.oreRemaining);
    assert.equal(Number(inventory[0].total), rock.oreRemaining);
    assert.equal((await get("s1", "a")).rocks.some((entry) => entry.id === rock.id), false);
    assert.equal((await get("s1", "a")).miningCycle, null);
    assert.equal((await post("s2/scan", "a", "POST")).status, 404);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
