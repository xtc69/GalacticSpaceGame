import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

test("research queue charges once, rolls back failures, and completes after its deadline", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./game.js");
  const { finishDueResearch } = await import("../services/researchProgress.js");
  const connection = await pool.getConnection();
  try {
    for (const sql of [
      "CREATE TEMPORARY TABLE players (id VARCHAR(36) PRIMARY KEY, credits BIGINT, experience_points BIGINT, level INT)",
      "CREATE TEMPORARY TABLE player_resources (player_id VARCHAR(36), resource VARCHAR(100), amount BIGINT UNSIGNED, PRIMARY KEY (player_id, resource))",
      "CREATE TEMPORARY TABLE player_research (player_id VARCHAR(36), research_id VARCHAR(32), PRIMARY KEY (player_id, research_id))",
      "CREATE TEMPORARY TABLE research_prerequisites (research_id VARCHAR(32), prerequisite_id VARCHAR(32), PRIMARY KEY (research_id, prerequisite_id))",
      "CREATE TEMPORARY TABLE player_research_queue (player_id VARCHAR(36) PRIMARY KEY, research_id VARCHAR(32), finishes_at DATETIME(3))",
    ]) await connection.execute(sql);
    await connection.execute("INSERT INTO players VALUES ('player', 5000, 0, 1)");
    await connection.execute("INSERT INTO player_resources VALUES ('player', 'Titanium', 99)");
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
    const url = `http://127.0.0.1:${server.address().port}/research`;
    const headers = { Authorization: `Bearer ${signToken({ id: "player", username: "test" })}` };
    const post = (id) => fetch(`${url}/${id}`, { method: "POST", headers });

    assert.equal((await post("fleet")).status, 400);
    let [players] = await connection.execute("SELECT credits FROM players WHERE id = 'player'");
    assert.equal(Number(players[0].credits), 5000);
    await connection.execute("UPDATE player_resources SET amount = 100 WHERE player_id = 'player'");
    assert.equal((await post("fleet")).status, 200);
    assert.equal((await post("economy")).status, 409);
    [players] = await connection.execute("SELECT credits FROM players WHERE id = 'player'");
    assert.equal(Number(players[0].credits), 2500);
    const [queued] = await connection.execute(
      "SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), finishes_at) AS seconds FROM player_research_queue",
    );
    assert.ok(queued[0].seconds >= 86390 && queued[0].seconds <= 86400);
    await connection.execute("UPDATE player_research_queue SET finishes_at = TIMESTAMPADD(SECOND, -1, UTC_TIMESTAMP(3))");
    await connection.beginTransaction();
    assert.equal((await finishDueResearch(connection, "player")).researchId, "fleet");
    await connection.commit();
    assert.equal((await post("fleet")).status, 200);
    [players] = await connection.execute("SELECT credits FROM players WHERE id = 'player'");
    assert.equal(Number(players[0].credits), 2500);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
