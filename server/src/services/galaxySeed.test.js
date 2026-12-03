import assert from "node:assert/strict";
import test from "node:test";
import { getPlanetName } from "./planetNames.js";
import { systemPosition } from "./mapLayout.js";

test("seeding adds the outer systems and their planets without overwriting existing locations or reserves", async (t) => {
  process.env.MYSQL_HOST ||= "127.0.0.1";
  process.env.MYSQL_USER ||= "test";
  process.env.MYSQL_DATABASE ||= "galaxy_seed_test";
  const { pool, seedGalaxy } = await import("../db.js");
  if (process.env.RUN_MYSQL_TEMP_TESTS !== "1") t.after(() => pool.end());
  let systemCount = 0;
  let planetCount = 0;
  let lastSystem;
  let lastPlanet;
  const connection = {
    async execute(sql, values) {
      if (sql.includes("INSERT INTO `galaxies`")) {
        assert.doesNotMatch(sql.split("ON DUPLICATE KEY UPDATE")[1], /map_x|map_y/);
        systemCount += values.length / 5;
        lastSystem = values.slice(-5);
      } else if (sql.includes("INSERT INTO `planets`")) {
        assert.match(sql, /ON DUPLICATE KEY UPDATE `id` = `id`/);
        planetCount += values.length / 12;
        lastPlanet = values.slice(-12);
      } else {
        throw new Error(`Unexpected seed query: ${sql}`);
      }
    },
  };
  await seedGalaxy(connection);
  assert.equal(systemCount, 4800);
  assert.equal(planetCount, 48000);
  assert.equal(lastSystem[0], 4800);
  assert.deepEqual({ x: lastSystem[2], y: lastSystem[3] }, systemPosition(4800));
  assert.deepEqual(lastPlanet.slice(0, 3), [48000, 4800, 10]);
  assert.equal(lastPlanet[3], getPlanetName(4800, 10));
});

test("galaxy initialization preserves existing planet ore and reserve", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async () => {
  const { pool, seedGalaxy } = await import("../db.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute(`
      CREATE TEMPORARY TABLE galaxies (
        id INT PRIMARY KEY, name VARCHAR(32) NOT NULL UNIQUE,
        map_x DOUBLE NOT NULL, map_y DOUBLE NOT NULL, star_type VARCHAR(16) NOT NULL
      )
    `);
    await connection.execute(`
      CREATE TEMPORARY TABLE planets (
        id INT PRIMARY KEY, galaxy_id INT NOT NULL, planet_number TINYINT NOT NULL,
        name VARCHAR(40) NOT NULL, orbit_x DOUBLE NOT NULL, orbit_y DOUBLE NOT NULL,
        planet_type VARCHAR(16) NOT NULL, resource VARCHAR(32) NOT NULL,
        ore_reserve BIGINT UNSIGNED NOT NULL, level TINYINT NOT NULL,
        tier VARCHAR(16) NOT NULL, activity VARCHAR(16) NOT NULL,
        UNIQUE KEY unique_planet_per_galaxy (galaxy_id, planet_number)
      )
    `);
    await connection.execute(`
      INSERT INTO planets
        (id, galaxy_id, planet_number, name, orbit_x, orbit_y, planet_type,
         resource, ore_reserve, level, tier, activity)
      VALUES (1, 1, 1, 'Existing', 0, 0, 'mining', 'Aetherite', 13, 1, 'safe', 'PvE')
    `);
    await seedGalaxy(connection);
    const [existing] = await connection.execute("SELECT name, resource, ore_reserve FROM planets WHERE id = 1");
    assert.equal(existing[0].name, "Existing");
    assert.equal(existing[0].resource, "Aetherite");
    assert.equal(Number(existing[0].ore_reserve), 13);
    const [count] = await connection.execute("SELECT COUNT(*) AS count FROM planets");
    assert.equal(Number(count[0].count), 48000);
    const [created] = await connection.execute("SELECT name FROM planets WHERE id = 2");
    assert.equal(created[0].name, getPlanetName(1, 2));

    await seedGalaxy(connection, { restoreOreReserves: true });
    const [reset] = await connection.execute("SELECT resource, ore_reserve FROM planets WHERE id = 1");
    assert.notEqual(reset[0].resource, "Aetherite");
    assert.ok(Number(reset[0].ore_reserve) > 13);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
