import { executeQuery, withTransaction } from "../db.js";
import { awardExperience } from "./experience.js";

export async function finishDueResearch(connection, playerId) {
  const [players] = await connection.execute(
    "SELECT id FROM players WHERE id = ? LIMIT 1 FOR UPDATE",
    [playerId],
  );
  if (!players.length) throw Object.assign(new Error("Player not found"), { status: 404 });

  const [due] = await connection.execute(
    `SELECT research_id AS researchId FROM player_research_queue
     WHERE player_id = ? AND finishes_at <= UTC_TIMESTAMP(3) FOR UPDATE`,
    [playerId],
  );
  if (!due.length) return null;

  const [insert] = await connection.execute(
    "INSERT IGNORE INTO player_research (player_id, research_id) VALUES (?, ?)",
    [playerId, due[0].researchId],
  );
  const experienceAwarded = insert.affectedRows === 1
    ? await awardExperience(connection, playerId, "research")
    : 0;
  await connection.execute("DELETE FROM player_research_queue WHERE player_id = ?", [playerId]);
  return { researchId: due[0].researchId, experienceAwarded };
}

export async function finishAllDueResearch(io) {
  const due = await executeQuery(
    `SELECT player_id AS playerId FROM player_research_queue
     WHERE finishes_at <= UTC_TIMESTAMP(3) ORDER BY finishes_at`,
  );
  for (const { playerId } of due) {
    const finished = await withTransaction((connection) => finishDueResearch(connection, playerId));
    if (finished) {
      io.to(playerId).emit("research:update");
      if (finished.experienceAwarded > 0) io.to(playerId).emit("player:update");
    }
  }
}
