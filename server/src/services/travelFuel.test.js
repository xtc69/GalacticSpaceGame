import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { getConsumedFuel, getTravelFuelCost, consumeTravelFuel } from "./travelFuel.js";
import { deriveShipDesign, validateShipDesign } from "./shipDesign.js";

test("travel speed trades time for fuel and consumption follows progress", () => {
  assert.equal(getTravelFuelCost(5, "warp"), 5);
  assert.equal(getTravelFuelCost(5, "slow"), 3);
  assert.equal(getConsumedFuel(10, 25, 100), 2);
  assert.equal(getConsumedFuel(10, 100, 100), 10);
  assert.equal(getConsumedFuel(10, 150, 100), 10);
  assert.throws(() => getTravelFuelCost(5, "invalid"), RangeError);
});

test("tank level is budgeted and determines fuel capacity", () => {
  const input = {
    classId: 1, designName: "Test", sizeLevel: 4, engineLevel: 6,
    armorLevel: 6, weaponLevel: 7, cargoLevel: 7, fuelLevel: 5,
  };
  const validated = validateShipDesign(input);
  assert.equal(validated.pointsUsed, 35);
  assert.equal(deriveShipDesign({
    base_hp: 100, base_shield: 100, base_attack: 100, base_defense: 100,
    base_cargo: 100, crew_capacity: 10, build_cost: 100, build_time_minutes: 10,
  }, validated.levels).fuelCapacity, 1000);
  assert.throws(() => validateShipDesign({ ...input, fuelLevel: 6 }), /budget/);
});

test("fuel burns once per elapsed portion and stopping preserves used fuel", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("../routes/fleet.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute("CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY, game_time_at DATETIME(3))");
    await connection.execute("CREATE TEMPORARY TABLE ships (id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), status VARCHAR(16), location_planet_id INT, fuel INT, destination_x FLOAT, destination_y FLOAT, destination_name VARCHAR(50))");
    await connection.execute("CREATE TEMPORARY TABLE fleet_movements (id INT PRIMARY KEY, ship_id VARCHAR(36), player_id VARCHAR(36), status VARCHAR(16), started_game_at DATETIME(3), estimated_arrival DATETIME(3), fuel_total INT, fuel_consumed INT)");
    await connection.execute("CREATE TEMPORARY TABLE planet_mining (player_id VARCHAR(36), planet_id INT, last_cycle_at DATETIME(3))");
    await connection.execute("CREATE TEMPORARY TABLE player_mining_targets (player_id VARCHAR(36), ship_id VARCHAR(36))");
    await connection.execute("INSERT INTO game_clock VALUES (1, '2026-01-01 00:00:50')");
    await connection.execute("INSERT INTO ships VALUES ('s1', 'a', 'moving', 1, 100, 2, 3, 'Destination'), ('s2', 'a', 'moving', 1, 100, 2, 3, 'Destination')");
    await connection.execute("INSERT INTO fleet_movements VALUES (1, 's1', 'a', 'moving', '2026-01-01 00:00:00', '2026-01-01 00:01:40', 20, 0), (2, 's2', 'a', 'moving', '2026-01-01 00:00:00', '2026-01-01 00:01:40', 20, 0)");
    await connection.execute("INSERT INTO planet_mining VALUES ('a', 1, '2026-01-01 00:00:00')");
    await connection.execute("INSERT INTO player_mining_targets VALUES ('a', 's1')");
    await consumeTravelFuel(connection, "2026-01-01 00:00:25", 1);
    await consumeTravelFuel(connection, "2026-01-01 00:00:25", 1);
    let [ships] = await connection.execute("SELECT id, fuel FROM ships ORDER BY id");
    assert.deepEqual(ships.map((ship) => Number(ship.fuel)), [95, 100]);

    t.mock.method(pool, "getConnection", async () => ({
      execute: (...args) => connection.execute(...args),
      beginTransaction: () => connection.beginTransaction(),
      commit: () => connection.commit(),
      rollback: () => connection.rollback(),
      release() {},
    }));
    const app = express();
    app.use(express.json(), router);
    app.set("io", { to: () => ({ emit() {} }) });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/move/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signToken({ id: "a", username: "A" })}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shipId: "s1" }),
    });
    assert.equal(response.status, 200);
    [ships] = await connection.execute("SELECT id, status, fuel, location_planet_id FROM ships ORDER BY id");
    assert.deepEqual(ships.map((ship) => Number(ship.fuel)), [90, 100]);
    assert.equal(ships[0].status, "idle");
    assert.equal(ships[0].location_planet_id, 1);
    const [movements] = await connection.execute("SELECT status, fuel_consumed FROM fleet_movements WHERE id = 1");
    assert.equal(movements[0].status, "cancelled");
    assert.equal(movements[0].fuel_consumed, 10);
    const [mining] = await connection.execute("SELECT TIMESTAMPDIFF(SECOND, last_cycle_at, '2026-01-01 00:00:50') AS age FROM planet_mining");
    assert.equal(mining[0].age, 0);
    const foreign = await fetch(`http://127.0.0.1:${server.address().port}/move/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signToken({ id: "other", username: "Other" })}`, "Content-Type": "application/json" },
      body: JSON.stringify({ shipId: "s2" }),
    });
    assert.equal(foreign.status, 404);
    await consumeTravelFuel(connection, "2026-01-01 00:01:40");
    [ships] = await connection.execute("SELECT id, fuel FROM ships ORDER BY id");
    assert.deepEqual(ships.map((ship) => Number(ship.fuel)), [90, 80]);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
