import { ALLIANCE_EXPERIENCE_IDS } from "./researchCatalog.js";

export const STARTING_PLAYER_PROFILE = Object.freeze({
  credits: 0,
  rank: "Commander",
  level: 1,
  experiencePoints: 0,
  guild: "Guild 435",
  stats: Object.freeze({
    attack: 8420,
    defense: 6310,
    shield: 5120,
    cargo: 92000,
  }),
});

const ACTION_EXPERIENCE = Object.freeze({
  exploration: 20,
  construction: 20,
  constructionUpgrade: 10,
  research: 30,
  shipDesign: 10,
  shipBuild: 20,
  fleetCreate: 5,
  fleetAddShip: 2,
  pvpEngagement: 10,
});

export function getLevelForExperience(experiencePoints) {
  if (!Number.isSafeInteger(experiencePoints) || experiencePoints < 0) {
    throw new RangeError("Experience points must be a non-negative safe integer");
  }
  return 1 + Math.floor(Math.sqrt(experiencePoints / 100));
}

export function getExperienceAward(action, amount = 0) {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError("Experience award amount must be a non-negative number");
  }
  if (action === "mining") return amount > 0 ? Math.min(100, 1 + Math.floor(amount / 10)) : 0;
  if (action === "travel") return Math.min(100, 5 + Math.floor(amount / 20));
  const reward = ACTION_EXPERIENCE[action];
  if (reward === undefined) throw new Error(`Unknown experience action: ${action}`);
  return reward;
}

export async function awardExperience(connection, playerId, action, amount = 0) {
  const basePoints = getExperienceAward(action, amount);
  if (basePoints === 0) return 0;

  const [players] = await connection.execute(
    `SELECT experience_points,
            (
              SELECT COUNT(*) FROM player_research
              WHERE player_id = players.id AND research_id IN (${ALLIANCE_EXPERIENCE_IDS.map(() => "?").join(", ")})
            ) AS allianceExperienceLevel
     FROM players
     WHERE id = ?
     LIMIT 1 FOR UPDATE`,
    [...ALLIANCE_EXPERIENCE_IDS, playerId],
  );
  const player = players[0];
  if (!player) throw new Error("Cannot award experience to a missing player");

  const pointsEarned = Math.round(basePoints * (1 + Number(player.allianceExperienceLevel) * 0.1));
  const currentExperience = Number(player.experience_points);
  if (!Number.isSafeInteger(currentExperience) || currentExperience < 0) {
    throw new RangeError("Player experience points are outside the supported range");
  }
  const totalExperience = currentExperience + pointsEarned;
  if (!Number.isSafeInteger(totalExperience)) {
    throw new RangeError("Awarded experience points exceed the supported range");
  }

  await connection.execute(
    `UPDATE players
     SET experience_points = ?, level = ?
     WHERE id = ?`,
    [totalExperience, getLevelForExperience(totalExperience), playerId],
  );
  return pointsEarned;
}

