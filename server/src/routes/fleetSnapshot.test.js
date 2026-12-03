import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

test("fleet snapshot exposes the active trip identity and destination", async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  process.env.MYSQL_HOST ||= "127.0.0.1";
  process.env.MYSQL_USER ||= "test";
  process.env.MYSQL_DATABASE ||= "fleet_snapshot_test";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./game.js");
  if (process.env.RUN_MYSQL_TEMP_TESTS !== "1") t.after(() => pool.end());
  t.mock.method(pool, "getConnection", async () => ({
    async execute(sql, values) {
      assert.match(sql, /m\.id AS movementId/);
      assert.match(sql, /m\.destination_name AS movementDestinationName/);
      assert.deepEqual(values, ["a"]);
      return [[{
        id: "own", status: "moving", locationGalaxyId: 1,
        movementId: 7, movementDestinationName: "Haven",
        destinationGalaxyId: 2, destinationPlanetNumber: 3,
        movementElapsedSeconds: 30, movementDurationSeconds: 120,
        movementFuelTotal: 20, movementFuelConsumed: 5,
      }]];
    },
    release() {},
  }));
  const app = express();
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const headers = { Authorization: `Bearer ${signToken({ id: "a", username: "Alice" })}` };
  const response = await fetch(`http://127.0.0.1:${server.address().port}/fleet`, { headers });
  assert.equal(response.status, 200);
  const [ship] = await response.json();
  assert.equal(ship.movement.id, 7);
  assert.equal(ship.movement.destinationName, "Haven");
  assert.equal(ship.movement.destinationGalaxyId, 2);
  assert.equal(ship.movement.elapsedGameSeconds, 30);
});

test("fleet snapshot exposes only the owner's tracked movement and game-time progress", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  process.env.GAME_TIME_MULTIPLIER = "3";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./game.js");
  const connection = await pool.getConnection();
  try {
    const tables = [
      `CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, galaxy_id INT, planet_number INT)`,
      `CREATE TEMPORARY TABLE ship_classes (id INT PRIMARY KEY, class_name VARCHAR(32))`,
      `CREATE TEMPORARY TABLE ship_designs (id INT PRIMARY KEY, design_name VARCHAR(32), length_m INT, beam_m INT)`,
      `CREATE TEMPORARY TABLE ships (
        id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), name VARCHAR(32), location_name VARCHAR(32),
        hp INT, hp_max INT, shield INT, status VARCHAR(16), speed_rating INT, attack INT, defense INT,
        cargo_capacity INT, crew_count INT, fuel INT, fuel_capacity INT, design_id INT,
        location_planet_id INT, design_name VARCHAR(32), design_length_m INT, design_beam_m INT,
        class_id INT, mining_tool VARCHAR(32), built_at DATETIME
      )`,
      `CREATE TEMPORARY TABLE fleet_movements (
        id INT PRIMARY KEY, ship_id VARCHAR(36), player_id VARCHAR(36), status VARCHAR(16),
        destination_planet_id INT, started_game_at DATETIME(3), estimated_arrival DATETIME(3), destination_name VARCHAR(255),
        fuel_total INT DEFAULT 0, fuel_consumed INT DEFAULT 0
      )`,
      `CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY, game_time_at DATETIME(3))`,
    ];
    for (const sql of tables) await connection.execute(sql);
    await connection.execute("INSERT INTO planets VALUES (1, 1, 1), (2, 1, 2)");
    await connection.execute("INSERT INTO game_clock VALUES (1, '2026-01-01 00:00:30')");
    await connection.execute("INSERT INTO ships (id, player_id, name, status, location_planet_id) VALUES ('own', 'a', 'Explorer', 'moving', 1), ('legacy', 'a', 'Old', 'moving', 1), ('other', 'b', 'Secret', 'moving', 1)");
    await connection.execute("INSERT INTO fleet_movements VALUES (1, 'own', 'a', 'moving', 2, '2026-01-01 00:00:00', '2026-01-01 00:02:00', 'Destination', 20, 5), (2, 'legacy', 'a', 'moving', 2, NULL, '2026-01-01 00:02:00', 'Destination', 0, 0), (3, 'other', 'b', 'moving', 2, '2026-01-01 00:00:00', '2026-01-01 00:02:00', 'Destination', 20, 5)");
    await connection.execute("CREATE TEMPORARY TABLE destination_planets AS SELECT * FROM planets");
    await connection.execute("CREATE TEMPORARY TABLE active_movements AS SELECT * FROM fleet_movements");
    t.mock.method(pool, "getConnection", async () => ({
      execute: (sql, values) => connection.execute(
        sql.replace("FROM fleet_movements active", "FROM active_movements active")
          .replace("LEFT JOIN planets destination", "LEFT JOIN destination_planets destination"),
        values,
      ),
      release() {},
    }));
    const app = express();
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    const headers = { Authorization: `Bearer ${signToken({ id: "a", username: "Alice" })}` };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/fleet`, { headers });
    assert.equal(response.status, 200);
    const ships = await response.json();
    assert.deepEqual(ships.map((ship) => ship.id).sort(), ["legacy", "own"]);
    assert.deepEqual(ships.find((ship) => ship.id === "own").movement, {
      id: 1, destinationName: "Destination",
      destinationGalaxyId: 1, destinationPlanetNumber: 2,
      elapsedGameSeconds: 30, durationGameSeconds: 120, timeMultiplier: 3, fuelTotal: 20, fuelConsumed: 5,
    });
    assert.equal(ships.find((ship) => ship.id === "legacy").movement, null);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/fleet`)).status, 401);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
