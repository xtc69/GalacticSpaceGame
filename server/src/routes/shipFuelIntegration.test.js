import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

test("designed ships start full and slow travel reserves less fuel", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./fleet.js");
  const connection = await pool.getConnection();
  try {
    const tables = [
      `CREATE TEMPORARY TABLE players (id VARCHAR(36) PRIMARY KEY, credits BIGINT, experience_points BIGINT, level INT)`,
      `CREATE TEMPORARY TABLE ship_classes (id INT PRIMARY KEY, class_name VARCHAR(50), base_hp INT, base_shield INT, base_attack INT, base_defense INT, base_cargo INT, crew_capacity INT, build_cost INT, build_time_minutes INT)`,
      `CREATE TEMPORARY TABLE ship_designs (id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), class_id INT, design_name VARCHAR(64), size_level INT, engine_level INT, armor_level INT, weapon_level INT, cargo_level INT, fuel_level INT, length_m INT, beam_m INT, budget_points INT, points_used INT, hp_max INT, shield_max INT, attack INT, defense INT, cargo_capacity INT, crew_capacity INT, speed_rating INT, build_cost BIGINT, build_time_minutes INT)`,
      `CREATE TEMPORARY TABLE ships (id VARCHAR(36) PRIMARY KEY, player_id VARCHAR(36), class_id INT, design_id VARCHAR(36), design_name VARCHAR(64), design_length_m INT, design_beam_m INT, name VARCHAR(64), status VARCHAR(16), hp INT, hp_max INT, shield INT, shield_max INT, attack INT, defense INT, speed_rating INT, cargo_capacity INT, crew_count INT, fuel INT, fuel_capacity INT, built_at DATETIME(3), location_x FLOAT, location_y FLOAT, location_name VARCHAR(64), location_planet_id INT, destination_x FLOAT, destination_y FLOAT, destination_name VARCHAR(64))`,
      `CREATE TEMPORARY TABLE galaxies (id INT PRIMARY KEY, map_x FLOAT, map_y FLOAT)`,
      `CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, owner_player_id VARCHAR(36), galaxy_id INT, planet_number INT, name VARCHAR(64), orbit_x FLOAT, orbit_y FLOAT)`,
      `CREATE TEMPORARY TABLE player_surveyed_systems (player_id VARCHAR(36), galaxy_id INT)`,
      `CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY, game_time_at DATETIME(3))`,
      `CREATE TEMPORARY TABLE fleet_movements (id INT AUTO_INCREMENT PRIMARY KEY, player_id VARCHAR(36), ship_id VARCHAR(36), destination_x FLOAT, destination_y FLOAT, destination_name VARCHAR(64), destination_planet_id INT, distance INT, estimated_arrival DATETIME(3), started_game_at DATETIME(3), fuel_total INT, status VARCHAR(16))`,
      `CREATE TEMPORARY TABLE wallet_transactions (player_id VARCHAR(36), transaction_type VARCHAR(16), resource VARCHAR(64), quantity INT, unit_price INT, total_credits INT, details VARCHAR(64))`,
    ];
    for (const sql of tables) await connection.execute(sql);
    await connection.execute("INSERT INTO players VALUES ('a', 1000000, 0, 1)");
    await connection.execute("INSERT INTO ship_classes VALUES (1, 'Frigate', 100, 100, 100, 100, 100, 10, 100, 10)");
    await connection.execute("INSERT INTO galaxies VALUES (1, 10, 10)");
    await connection.execute("INSERT INTO planets VALUES (1, 'a', 1, 1, 'Home', 10, 20), (2, NULL, 1, 2, 'Target', 40, 20)");
    await connection.execute("INSERT INTO player_surveyed_systems VALUES ('a', 1)");
    await connection.execute("INSERT INTO game_clock VALUES (1, '2026-01-01 00:00:00')");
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
    const url = `http://127.0.0.1:${server.address().port}`;
    const headers = { Authorization: `Bearer ${signToken({ id: "a", username: "A" })}`, "Content-Type": "application/json" };
    const post = (path, body) => fetch(`${url}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const saved = await post("/designs", {
      classId: 1, designName: "Tank", sizeLevel: 4, engineLevel: 6, armorLevel: 6,
      weaponLevel: 7, cargoLevel: 7, fuelLevel: 5,
    });
    assert.equal(saved.status, 201);
    const design = (await saved.json()).design;
    assert.equal(design.fuel_level, 5);
    const built = await post("/build", { designId: design.id, shipName: "Explorer" });
    assert.equal(built.status, 201);
    const shipId = (await built.json()).ship.id;
    const [ships] = await connection.execute("SELECT fuel, fuel_capacity FROM ships WHERE id = ?", [shipId]);
    assert.equal(ships[0].fuel, 1000);
    assert.equal(ships[0].fuel_capacity, 1000);
    await connection.execute("UPDATE ships SET status = 'idle', fuel = 14 WHERE id = ?", [shipId]);
    const dispatch = () => post("/move/planet", { shipId, galaxyId: 1, planetNumber: 2, speed: "slow" });
    assert.equal((await dispatch()).status, 409);
    await connection.execute("UPDATE ships SET fuel = 1000 WHERE id = ?", [shipId]);
    const response = await dispatch();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).fuelCost, 15);
    const [movements] = await connection.execute("SELECT fuel_total, TIMESTAMPDIFF(MINUTE, started_game_at, estimated_arrival) AS minutes FROM fleet_movements");
    assert.equal(movements[0].fuel_total, 15);
    assert.equal(movements[0].minutes, 6);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
