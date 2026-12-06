import assert from "node:assert/strict";
import test from "node:test";
import { canMineOre, getRockCount, initializePlanetRocks, mineSelectedRocks, respawnDueRocks } from "./miningRocks.js";

test("starter mining permits only the two normal ores", () => {
  assert.equal(canMineOre("Titanium"), true);
  assert.equal(canMineOre("Helium-3"), true);
  assert.equal(canMineOre("Dark matter"), false);
  assert.equal(canMineOre("Unrecognized"), false);
});

test("scans expand existing deposits without replacing rocks or overspending the reserve", async () => {
  const rocks = [
    { slot_index: 0, ore_remaining: 30 },
    { slot_index: 1, ore_remaining: 0 },
    { slot_index: 2, ore_remaining: 20 },
  ];
  const connection = {
    async execute(sql, values) {
      if (sql.startsWith("SELECT slot_index")) return [rocks];
      if (sql.includes("INSERT INTO planet_rocks")) {
        rocks.push({ slot_index: values[1], ore_remaining: values[4] });
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const planet = { id: 1, resource: "Titanium", ore_reserve: 500 };
  await initializePlanetRocks(connection, planet);
  assert.equal(rocks.length, getRockCount(planet.id));
  assert.deepEqual(rocks.slice(0, 3), [
    { slot_index: 0, ore_remaining: 30 },
    { slot_index: 1, ore_remaining: 0 },
    { slot_index: 2, ore_remaining: 20 },
  ]);
  for (let field = 0; field < 3; field += 1) {
    const count = rocks.filter((rock) => rock.slot_index % 3 === field).length;
    assert.ok(count >= 3 && count <= 7);
  }
  assert.ok(rocks.reduce((sum, rock) => sum + rock.ore_remaining, 0) <= planet.ore_reserve);
  await initializePlanetRocks(connection, planet);
  assert.equal(rocks.length, getRockCount(planet.id));

  rocks.length = 0;
  await initializePlanetRocks(connection, { ...planet, ore_reserve: 2 });
  assert.equal(rocks.length, 2);
  assert.equal(rocks.reduce((sum, rock) => sum + rock.ore_remaining, 0), 2);
  await initializePlanetRocks(connection, { ...planet, ore_reserve: 2 });
  assert.equal(rocks.length, 2);
});

test("shared rocks conserve reserves, deplete once, and respawn in game time", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async () => {
  const { pool } = await import("../db.js");
  const connection = await pool.getConnection();
  try {
    const tables = [
      `CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, resource VARCHAR(32), ore_reserve BIGINT UNSIGNED)`,
      `CREATE TEMPORARY TABLE players (id VARCHAR(36) PRIMARY KEY, experience_points BIGINT UNSIGNED, level INT)`,
      `CREATE TEMPORARY TABLE ships (id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), location_planet_id INT, status VARCHAR(16), mining_tool VARCHAR(32), design_id VARCHAR(36) NULL)`,
      `CREATE TEMPORARY TABLE ship_designs (id VARCHAR(36) PRIMARY KEY, weapon_level TINYINT)`,
      `CREATE TEMPORARY TABLE planet_mining (planet_id INT, player_id VARCHAR(36), last_cycle_at DATETIME(3), ore_mined BIGINT UNSIGNED, PRIMARY KEY (planet_id, player_id))`,
      `CREATE TEMPORARY TABLE planet_rocks (id INT AUTO_INCREMENT PRIMARY KEY, planet_id INT, slot_index TINYINT, resource VARCHAR(32), distance_ly DECIMAL(5,2), ore_remaining BIGINT UNSIGNED, respawn_at DATETIME(3), UNIQUE KEY (planet_id, slot_index))`,
      `CREATE TEMPORARY TABLE player_mining_targets (player_id VARCHAR(36) PRIMARY KEY, ship_id VARCHAR(36), rock_id INT, UNIQUE KEY (rock_id))`,
      `CREATE TEMPORARY TABLE player_resources (player_id VARCHAR(36), resource VARCHAR(100), amount BIGINT UNSIGNED, PRIMARY KEY (player_id, resource))`,
      `CREATE TEMPORARY TABLE economy_events (player_id VARCHAR(36), resource_type VARCHAR(100), amount BIGINT UNSIGNED, event_type VARCHAR(32))`,
    ];
    for (const sql of tables) await connection.execute(sql);
    await connection.execute("INSERT INTO planets VALUES (1, 'Titanium', 50), (2, 'Helium-3', 100)");
    await connection.execute("INSERT INTO players VALUES ('a', 0, 1), ('b', 0, 1)");
    await connection.execute("INSERT INTO ships VALUES ('s1', 'a', 1, 'idle', 'laser_cutter', NULL), ('s2', 'b', 1, 'idle', 'laser_cutter', NULL)");
    await connection.execute("INSERT INTO planet_mining VALUES (1, 'a', '2026-01-01 00:00:00', 0), (1, 'b', '2026-01-01 00:00:00', 0)");
    assert.deepEqual(await mineSelectedRocks(connection, "2026-01-01 00:00:10"), {
      changedMiningPlayers: [], changedExperiencePlayers: [],
    });
    await connection.execute("INSERT INTO planet_rocks (id, planet_id, slot_index, resource, distance_ly, ore_remaining) VALUES (10, 1, 0, 'Titanium', 90, 2)");
    await connection.execute("INSERT INTO player_mining_targets VALUES ('a', 's1', 10)");

    await initializePlanetRocks(connection, { id: 2, resource: "Helium-3", ore_reserve: 100 });
    await initializePlanetRocks(connection, { id: 2, resource: "Helium-3", ore_reserve: 100 });
    const [initial] = await connection.execute("SELECT COUNT(*) AS count, SUM(ore_remaining) AS total, MAX(distance_ly) AS max_distance FROM planet_rocks WHERE planet_id = 2");
    assert.equal(Number(initial[0].count), getRockCount(2));
    assert.ok(Number(initial[0].total) <= 100);
    assert.ok(Number(initial[0].max_distance) <= 90);

    const first = await mineSelectedRocks(connection, "2026-01-01 00:00:45");
    assert.deepEqual(new Set(first.changedMiningPlayers), new Set(["a"]));
    const [firstReserve] = await connection.execute("SELECT ore_reserve FROM planets WHERE id = 1");
    assert.equal(Number(firstReserve[0].ore_reserve), 49);
    const second = await mineSelectedRocks(connection, "2026-01-01 00:01:30");
    assert.deepEqual(new Set(second.changedMiningPlayers), new Set(["a"]));
    const [reserve] = await connection.execute("SELECT ore_reserve FROM planets WHERE id = 1");
    const [inventories] = await connection.execute("SELECT SUM(amount) AS total FROM player_resources");
    const [targets] = await connection.execute("SELECT COUNT(*) AS count FROM player_mining_targets");
    assert.equal(Number(reserve[0].ore_reserve), 48);
    assert.equal(Number(inventories[0].total), 2);
    assert.equal(Number(targets[0].count), 0);

    await respawnDueRocks(connection, "2026-01-01 00:01:59");
    let [rocks] = await connection.execute("SELECT id, ore_remaining FROM planet_rocks WHERE planet_id = 1");
    assert.equal(Number(rocks[0].id), 10);
    assert.equal(Number(rocks[0].ore_remaining), 0);
    await respawnDueRocks(connection, "2026-01-01 00:02:00");
    [rocks] = await connection.execute("SELECT id, ore_remaining, distance_ly FROM planet_rocks WHERE planet_id = 1");
    assert.notEqual(Number(rocks[0].id), 10);
    assert.ok(Number(rocks[0].ore_remaining) > 0 && Number(rocks[0].ore_remaining) <= 48);
    assert.ok(Number(rocks[0].distance_ly) <= 90);

    await connection.execute("INSERT INTO player_mining_targets VALUES ('a', 's1', ?)", [rocks[0].id]);
    await connection.execute("UPDATE ships SET status = 'moving' WHERE id = 's1'");
    assert.deepEqual(await mineSelectedRocks(connection, "2026-01-01 00:02:30"), {
      changedMiningPlayers: [], changedExperiencePlayers: [],
    });
    const [after] = await connection.execute("SELECT ore_reserve FROM planets WHERE id = 1");
    assert.equal(Number(after[0].ore_reserve), 48);

    await connection.execute("UPDATE ships SET status = 'idle' WHERE id = 's1'");
    await connection.execute("UPDATE planet_mining SET last_cycle_at = '2026-01-01 00:02:30'");
    await connection.execute("INSERT INTO planet_rocks (id, planet_id, slot_index, resource, distance_ly, ore_remaining) VALUES (100, 1, 1, 'Titanium', 10, 2)");
    await connection.execute("INSERT INTO player_mining_targets VALUES ('b', 's2', 100)");
    const both = await mineSelectedRocks(connection, "2026-01-01 00:03:15");
    assert.deepEqual(new Set(both.changedExperiencePlayers), new Set(["a", "b"]));
    const [afterBoth] = await connection.execute("SELECT ore_reserve FROM planets WHERE id = 1");
    assert.equal(Number(afterBoth[0].ore_reserve), 46);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
