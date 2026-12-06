import { randomInt } from "node:crypto";
import { awardExperience } from "./experience.js";
import { miningCycleMicroseconds } from "./miningCycle.js";

const RESPAWN_SECONDS = {
  Titanium: 30,
  "Helium-3": 120,
  Crystals: 300,
  "Dark matter": 900,
};
const STARTER_ORES = new Set(["Titanium", "Helium-3"]);
// Rock distance is stored in thousands of km from the planet (the column keeps its legacy name).
export const ROCK_KM_PER_UNIT = 1000;

export function canMineOre(resource) {
  return STARTER_ORES.has(resource);
}

export function getRockCount(planetId) {
  return 3 * [3, 5, 7][(Math.imul(planetId, 0x9e3779b1) >>> 0) % 3];
}

export function getRespawnSeconds(resource) {
  const seconds = RESPAWN_SECONDS[resource];
  if (seconds === undefined) throw new Error(`No rock respawn rate configured for ${resource}`);
  return seconds;
}

function safeReserve(value) {
  const reserve = Number(value);
  if (!Number.isSafeInteger(reserve) || reserve < 0) {
    throw new RangeError("Planet ore reserve is outside the supported range");
  }
  return reserve;
}

async function insertRock(connection, planet, slotIndex, available) {
  if (available < 1) return 0;
  const maximum = Math.max(1, Math.floor(available / (getRockCount(planet.id) + 1)));
  const amount = randomInt(Math.max(1, Math.ceil(maximum / 2)), maximum + 1);
  const distance = randomInt(1, 9001) / 100;
  await connection.execute(
    `INSERT INTO planet_rocks
       (planet_id, slot_index, resource, distance_ly, ore_remaining, respawn_at)
     VALUES (?, ?, ?, ?, ?, NULL)`,
    [planet.id, slotIndex, planet.resource, distance, amount],
  );
  return amount;
}

// Callers hold the game-clock lock before locking the planet.
export async function initializePlanetRocks(connection, planet) {
  const [existing] = await connection.execute(
    "SELECT slot_index, ore_remaining FROM planet_rocks WHERE planet_id = ?",
    [planet.id],
  );
  const slots = new Set(existing.map((rock) => Number(rock.slot_index)));
  const allocated = existing.reduce((sum, rock) => sum + safeReserve(rock.ore_remaining), 0);
  let available = safeReserve(planet.ore_reserve) - safeReserve(allocated);
  if (available < 0) throw new Error("Allocated rock ore exceeds the planet reserve");
  const count = getRockCount(planet.id);
  for (let slot = 0; slot < count && available > 0; slot += 1) {
    if (slots.has(slot)) continue;
    available -= await insertRock(connection, planet, slot, available);
  }
}

export async function respawnDueRocks(connection, gameTime) {
  const [due] = await connection.execute(
    `SELECT r.id, r.planet_id, r.slot_index
     FROM planet_rocks r
     WHERE r.ore_remaining = 0 AND r.respawn_at <= ?
     ORDER BY r.planet_id, r.slot_index`,
    [gameTime],
  );
  for (const rock of due) {
    const [planets] = await connection.execute(
      "SELECT id, resource, ore_reserve FROM planets WHERE id = ? FOR UPDATE",
      [rock.planet_id],
    );
    if (!planets[0]) throw new Error("Rock planet no longer exists");
    const [allocated] = await connection.execute(
      "SELECT COALESCE(SUM(ore_remaining), 0) AS amount FROM planet_rocks WHERE planet_id = ?",
      [rock.planet_id],
    );
    const available = safeReserve(planets[0].ore_reserve) - safeReserve(allocated[0].amount);
    if (available < 0) throw new Error("Allocated rock ore exceeds the planet reserve");
    if (available === 0) continue;
    await connection.execute("DELETE FROM planet_rocks WHERE id = ? AND ore_remaining = 0", [rock.id]);
    await insertRock(connection, planets[0], rock.slot_index, available);
  }
}

export async function mineSelectedRocks(connection, gameTime) {
    const changedMiningPlayers = [];
    const changedExperiencePlayers = [];
    const [miningRows] = await connection.execute(
      `SELECT pm.planet_id, pm.player_id, pm.last_cycle_at, r.id AS rock_id, r.resource,
              TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, ?) AS elapsed_microseconds,
              (SELECT d.weapon_level FROM ships ws
               LEFT JOIN ship_designs d ON d.id = ws.design_id
               WHERE ws.id = t.ship_id) AS weapon_level,
              EXISTS (
                SELECT 1 FROM ships s
                WHERE s.id = t.ship_id AND s.player_id = pm.player_id
                  AND s.location_planet_id = pm.planet_id
                  AND s.status IN ('docked', 'idle') AND s.mining_tool = 'laser_cutter'
              ) AS cutter_present
       FROM planet_mining pm
       JOIN player_mining_targets t ON t.player_id = pm.player_id
       JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = pm.planet_id
       WHERE pm.last_cycle_at < ?
       ORDER BY pm.planet_id, pm.player_id
       FOR UPDATE`,
      [gameTime, gameTime],
    );
    for (const mining of miningRows) {
      const cycleMicroseconds = miningCycleMicroseconds({ weaponLevel: mining.weapon_level ?? 1, resource: mining.resource });
      const cycles = Math.max(0, Math.floor(Number(mining.elapsed_microseconds) / cycleMicroseconds));
      if (!Number(mining.cutter_present)) {
        await connection.execute(
          "UPDATE planet_mining SET last_cycle_at = ? WHERE planet_id = ? AND player_id = ?",
          [gameTime, mining.planet_id, mining.player_id],
        );
        continue;
      }
      if (cycles === 0) continue;
      const [planets] = await connection.execute(
        "SELECT ore_reserve FROM planets WHERE id = ? FOR UPDATE",
        [mining.planet_id],
      );
      const [rocks] = await connection.execute(
        "SELECT ore_remaining FROM planet_rocks WHERE id = ? AND planet_id = ? FOR UPDATE",
        [mining.rock_id, mining.planet_id],
      );
      if (!planets.length || !rocks.length) throw new Error("Mining target is unavailable");
      const reserve = safeReserve(planets[0].ore_reserve);
      const remaining = safeReserve(rocks[0].ore_remaining);
      if (remaining > reserve) throw new Error("Rock ore exceeds the planet reserve");
      if (!canMineOre(mining.resource)) throw new Error("Mining target requires an unavailable skill");
      const produced = Math.min(cycles, reserve, remaining);
      if (produced > 0) {
        await connection.execute(
          "UPDATE planets SET ore_reserve = ore_reserve - ? WHERE id = ?",
          [produced, mining.planet_id],
        );
        const exhausted = produced === remaining;
        await connection.execute(
          `UPDATE planet_rocks
           SET ore_remaining = ore_remaining - ?,
               respawn_at = IF(?, TIMESTAMPADD(SECOND, ?, TIMESTAMPADD(MICROSECOND, ?, ?)), NULL)
           WHERE id = ?`,
          [produced, exhausted ? 1 : 0, exhausted ? getRespawnSeconds(mining.resource) : 0,
            produced * cycleMicroseconds, mining.last_cycle_at, mining.rock_id],
        );
        await connection.execute(
          `INSERT INTO player_resources (player_id, resource, amount)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE amount = amount + VALUES(amount)`,
          [mining.player_id, mining.resource, produced],
        );
        await connection.execute(
          "INSERT INTO economy_events (player_id, resource_type, amount, event_type) VALUES (?, ?, ?, 'mined')",
          [mining.player_id, mining.resource, produced],
        );
        await awardExperience(connection, mining.player_id, "mining", produced);
        changedExperiencePlayers.push(mining.player_id);
        changedMiningPlayers.push(mining.player_id);
        if (exhausted) {
          const [targets] = await connection.execute(
            "SELECT player_id FROM player_mining_targets WHERE rock_id = ?",
            [mining.rock_id],
          );
          changedMiningPlayers.push(...targets.map(({ player_id }) => player_id));
          await connection.execute("DELETE FROM player_mining_targets WHERE rock_id = ?", [mining.rock_id]);
        }
      }
      await connection.execute(
        `UPDATE planet_mining
         SET last_cycle_at = TIMESTAMPADD(MICROSECOND, ?, last_cycle_at), ore_mined = ore_mined + ?
         WHERE planet_id = ? AND player_id = ?`,
        [cycles * cycleMicroseconds, produced, mining.planet_id, mining.player_id],
      );
    }
    return { changedMiningPlayers, changedExperiencePlayers };
}
