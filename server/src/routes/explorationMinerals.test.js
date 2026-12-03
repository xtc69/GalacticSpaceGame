import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

test("map survey returns actual types only for owned or surveyed planets", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./game.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute("CREATE TEMPORARY TABLE galaxies (id INT PRIMARY KEY, star_type VARCHAR(32))");
    await connection.execute("CREATE TEMPORARY TABLE planets (galaxy_id INT, planet_number INT, name VARCHAR(64), resource VARCHAR(32), planet_type VARCHAR(32), tier VARCHAR(16), owner_player_id VARCHAR(36), orbit_x DOUBLE, orbit_y DOUBLE)");
    await connection.execute("CREATE TEMPORARY TABLE player_surveyed_systems (player_id VARCHAR(36), galaxy_id INT)");
    await connection.execute("INSERT INTO galaxies VALUES (1, 'forge'), (2, 'archive'), (3, 'mining')");
    await connection.execute(`
      INSERT INTO planets VALUES
      (1, 1, 'Home', 'Titanium', 'mining', 'safe', 'player', 10, 20),
      (2, 1, 'Surveyed', 'Crystals', 'frontier', 'medium', NULL, 30, 40),
      (3, 1, 'Hidden', 'Dark matter', 'forge', 'hardcore', NULL, 50, 60)
    `);
    await connection.execute("INSERT INTO player_surveyed_systems VALUES ('player', 2)");
    t.mock.method(pool, "getConnection", async () => ({
      execute: (...args) => connection.execute(...args),
      release() {},
    }));
    const app = express();
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/exploration/minerals`, {
      headers: { Authorization: `Bearer ${signToken({ id: "player", username: "test" })}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [
      { galaxyId: 1, planetNumber: 1, x: 10, y: 20, name: "Home", resource: "Titanium", planetType: "mining", tier: "safe", galaxyType: "forge" },
      { galaxyId: 2, planetNumber: 1, x: 30, y: 40, name: "Surveyed", resource: "Crystals", planetType: "frontier", tier: "medium", galaxyType: "archive" },
    ]);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
