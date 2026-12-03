import assert from "node:assert/strict";
import test from "node:test";
import { getPlanetName, migratePlanetNames } from "./planetNames.js";

test("generated planet names are stable, varied and unique for the existing chart", () => {
  const names = new Set();
  for (let galaxy = 1; galaxy <= 1200; galaxy += 1) {
    for (let planet = 1; planet <= 10; planet += 1) {
      const name = getPlanetName(galaxy, planet);
      assert.equal(name, getPlanetName(galaxy, planet));
      assert.ok(name.length <= 40);
      names.add(name);
    }
  }
  assert.equal(names.size, 12000);
  assert.ok(new Set([...names].map((name) => name.split(" ")[0])).size > 400);
});

test("a failed name migration rolls back instead of committing partial changes", async () => {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push("begin"); },
    async execute(sql) {
      if (sql.includes("FROM game_clock")) return [[]];
      if (sql.includes("SELECT id, galaxy_id")) return [[{ id: 1, galaxyId: 1, planetNumber: 1 }]];
      throw new Error("update failed");
    },
    async commit() { calls.push("commit"); },
    async rollback() { calls.push("rollback"); },
  };
  await assert.rejects(migratePlanetNames(connection), /update failed/);
  assert.deepEqual(calls, ["begin", "rollback"]);
});

test("planet name migration preserves custom names and updates tracked locations", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async () => {
  const { pool } = await import("../db.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute("CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY)");
    await connection.execute("CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, galaxy_id INT, planet_number INT, name VARCHAR(40))");
    await connection.execute("CREATE TEMPORARY TABLE ships (id INT PRIMARY KEY, location_planet_id INT, location_name VARCHAR(255), destination_name VARCHAR(255))");
    await connection.execute("CREATE TEMPORARY TABLE fleet_movements (id INT PRIMARY KEY, ship_id INT, destination_planet_id INT, destination_name VARCHAR(255), status VARCHAR(16))");
    await connection.execute("INSERT INTO game_clock VALUES (1)");
    await connection.execute("INSERT INTO planets VALUES (1, 1, 1, 'Planet 01'), (2, 1, 2, 'Custom'), (3, 1, 3, 'Planet 03')");
    await connection.execute("INSERT INTO ships VALUES (1, 1, 'Planet 01', 'Planet 03'), (2, 2, 'Custom', NULL)");
    await connection.execute("INSERT INTO fleet_movements VALUES (1, 1, 3, 'Planet 03', 'moving'), (2, 1, 1, 'Planet 01', 'arrived')");
    await migratePlanetNames(connection);
    await migratePlanetNames(connection);
    const [planets] = await connection.execute("SELECT id, name FROM planets ORDER BY id");
    assert.deepEqual(planets.map((row) => row.name), [getPlanetName(1, 1), "Custom", getPlanetName(1, 3)]);
    const [ships] = await connection.execute("SELECT location_name, destination_name FROM ships ORDER BY id");
    assert.deepEqual(ships.map((row) => [row.location_name, row.destination_name]), [[getPlanetName(1, 1), getPlanetName(1, 3)], ["Custom", null]]);
    const [movements] = await connection.execute("SELECT destination_name FROM fleet_movements ORDER BY id");
    assert.deepEqual(movements.map((row) => row.destination_name), [getPlanetName(1, 3), "Planet 01"]);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
