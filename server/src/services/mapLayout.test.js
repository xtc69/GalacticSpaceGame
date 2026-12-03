import assert from "node:assert/strict";
import test from "node:test";
import { MAP_SYSTEM_COUNT, migrateMapLayout, planetPositions, systemPosition } from "./mapLayout.js";

test("random layouts are stable, separated, and connected within the starting scan range", () => {
  const systems = Array.from({ length: MAP_SYSTEM_COUNT }, (_, index) => systemPosition(index + 1));
  const visited = new Set([0]);
  const pending = [0];
  const baseScanDistance = 8 * 94 / 65;
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const system = systems[pending[cursor]];
    for (let index = 0; index < systems.length; index++) {
      if (!visited.has(index) && Math.hypot(system.x - systems[index].x, system.y - systems[index].y) <= baseScanDistance) {
        visited.add(index);
        pending.push(index);
      }
    }
  }
  assert.equal(visited.size, MAP_SYSTEM_COUNT);
  for (let galaxyId = 1; galaxyId <= MAP_SYSTEM_COUNT; galaxyId++) {
    const planets = planetPositions(galaxyId, 10);
    for (let index = 0; index < planets.length; index++) {
      assert.ok(planets[index].x >= 18 && planets[index].x <= 82);
      assert.ok(planets[index].y >= 18 && planets[index].y <= 82);
      for (let other = 0; other < index; other++) {
        const distance = Math.hypot(planets[index].x - planets[other].x, planets[index].y - planets[other].y);
        assert.ok(distance >= 14 && distance <= 91);
      }
    }
  }
  assert.deepEqual(planetPositions(1, 10), planetPositions(1, 10));
  assert.notDeepEqual(planetPositions(1, 10), planetPositions(2, 10));
});

test("layout migration keeps active travel timing and updates tracked locations once", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async () => {
  const { pool } = await import("../db.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute("CREATE TEMPORARY TABLE game_clock (id INT PRIMARY KEY)");
    await connection.execute("CREATE TEMPORARY TABLE map_layout_migrations (id INT PRIMARY KEY)");
    await connection.execute("CREATE TEMPORARY TABLE galaxies (id INT PRIMARY KEY, map_x DOUBLE, map_y DOUBLE)");
    await connection.execute("CREATE TEMPORARY TABLE planets (id INT PRIMARY KEY, galaxy_id INT, planet_number INT, orbit_x DOUBLE, orbit_y DOUBLE)");
    await connection.execute("CREATE TEMPORARY TABLE ships (id INT PRIMARY KEY, location_planet_id INT, location_x DOUBLE, location_y DOUBLE, destination_x DOUBLE, destination_y DOUBLE)");
    await connection.execute("CREATE TEMPORARY TABLE fleet_movements (ship_id INT, destination_planet_id INT, destination_x DOUBLE, destination_y DOUBLE, status VARCHAR(16), distance INT, fuel_total INT)");
    await connection.execute("INSERT INTO game_clock VALUES (1)");
    await connection.execute("INSERT INTO galaxies VALUES (1, 1, 1)");
    await connection.execute("INSERT INTO planets VALUES (1, 1, 1, 1, 1), (2, 1, 2, 2, 2)");
    await connection.execute("INSERT INTO ships VALUES (1, 1, 1, 1, 2, 2)");
    await connection.execute("INSERT INTO fleet_movements VALUES (1, 2, 2, 2, 'moving', 47, 47)");
    await connection.execute("INSERT INTO planets VALUES (3, 1, 11, 3, 3)");
    await assert.rejects(migrateMapLayout(connection), /Invalid planet number/);
    const [unchanged] = await connection.execute("SELECT map_x, map_y FROM galaxies WHERE id = 1");
    assert.deepEqual(unchanged[0], { map_x: 1, map_y: 1 });
    await connection.execute("DELETE FROM planets WHERE id = 3");
    await migrateMapLayout(connection);
    const [shipRows] = await connection.execute("SELECT * FROM ships WHERE id = 1");
    const [movements] = await connection.execute("SELECT * FROM fleet_movements WHERE ship_id = 1");
    const positions = planetPositions(1, 10);
    assert.equal(shipRows[0].location_x, positions[0].x);
    assert.equal(shipRows[0].location_y, positions[0].y);
    assert.equal(shipRows[0].destination_x, positions[1].x);
    assert.equal(movements[0].destination_y, positions[1].y);
    assert.equal(movements[0].distance, 47);
    assert.equal(movements[0].fuel_total, 47);
    await connection.execute("UPDATE planets SET orbit_x = 99 WHERE id = 1");
    await migrateMapLayout(connection);
    const [planets] = await connection.execute("SELECT orbit_x FROM planets WHERE id = 1");
    assert.equal(planets[0].orbit_x, 99);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
