import assert from "node:assert/strict";
import test from "node:test";

test("due research persists once and immediately applies its XP bonus", {
  skip: process.env.RUN_MYSQL_TEMP_TESTS !== "1",
}, async () => {
  const { pool } = await import("../db.js");
  const { finishDueResearch } = await import("./researchProgress.js");
  const connection = await pool.getConnection();
  try {
    await connection.execute(`
      CREATE TEMPORARY TABLE players (
        id VARCHAR(36) PRIMARY KEY,
        experience_points BIGINT UNSIGNED NOT NULL,
        level INT NOT NULL
      )
    `);
    await connection.execute(`
      CREATE TEMPORARY TABLE player_research (
        player_id VARCHAR(36) NOT NULL,
        research_id VARCHAR(32) NOT NULL,
        PRIMARY KEY (player_id, research_id)
      )
    `);
    await connection.execute(`
      CREATE TEMPORARY TABLE player_research_queue (
        player_id VARCHAR(36) PRIMARY KEY,
        research_id VARCHAR(32) NOT NULL,
        finishes_at DATETIME(3) NOT NULL
      )
    `);
    await connection.execute("INSERT INTO players VALUES ('player', 0, 1)");
    await connection.execute("INSERT INTO player_research VALUES ('player', 'alliance_experience')");
    await connection.execute(`
      INSERT INTO player_research_queue VALUES
      ('player', 'alliance_experience_2', TIMESTAMPADD(SECOND, -1, UTC_TIMESTAMP(3)))
    `);

    await connection.beginTransaction();
    assert.deepEqual(await finishDueResearch(connection, "player"), {
      researchId: "alliance_experience_2", experienceAwarded: 36,
    });
    await connection.commit();
    const [players] = await connection.execute("SELECT experience_points FROM players WHERE id = 'player'");
    assert.equal(Number(players[0].experience_points), 36);
    const [completed] = await connection.execute("SELECT research_id FROM player_research WHERE player_id = 'player'");
    assert.equal(completed.length, 2);
    assert.equal(await finishDueResearch(connection, "player"), null);
  } finally {
    connection.destroy();
    await pool.end();
  }
});
