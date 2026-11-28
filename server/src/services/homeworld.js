import { randomInt, randomUUID } from "crypto";
import {
  GALAXY_COUNT,
  PLANETS_PER_GALAXY,
  withTransaction,
} from "../db.js";

export const HOMEWORLD_CAPACITY = GALAXY_COUNT * PLANETS_PER_GALAXY;

function homeworldCapacityError() {
  const error = new Error("No unclaimed starting planets remain");
  error.code = "HOMEWORLD_CAPACITY";
  return error;
}

export async function allocateHomeworld(connection, playerId) {
  const startingPlanetId = randomInt(1, HOMEWORLD_CAPACITY + 1);
  const [startingCandidates] = await connection.execute(
    `SELECT id, galaxy_id, planet_number, name, orbit_x, orbit_y,
            planet_type, resource, level, tier, activity
     FROM planets
     WHERE owner_player_id IS NULL AND id >= ?
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [startingPlanetId],
  );
  let planet = startingCandidates[0];

  if (!planet) {
    const [wrappedCandidates] = await connection.execute(
      `SELECT id, galaxy_id, planet_number, name, orbit_x, orbit_y,
              planet_type, resource, level, tier, activity
       FROM planets
       WHERE owner_player_id IS NULL AND id < ?
       ORDER BY id
       LIMIT 1
       FOR UPDATE`,
      [startingPlanetId],
    );
    planet = wrappedCandidates[0];
  }

  if (!planet) throw homeworldCapacityError();

  const [claim] = await connection.execute(
    `UPDATE planets
     SET owner_player_id = ?
     WHERE id = ? AND owner_player_id IS NULL`,
    [playerId, planet.id],
  );
  if (claim.affectedRows !== 1) {
    throw new Error("Unable to reserve the selected homeworld");
  }

  return planet;
}

export async function provisionStartingAssets(connection, playerId, homeworld) {
  const [clockRows] = await connection.execute(
    "SELECT game_time_at FROM game_clock WHERE id = 1",
  );
  if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");

  await connection.execute(
    `INSERT IGNORE INTO planet_mining
      (planet_id, player_id, workers_available, workers_assigned, ore_mined, last_cycle_at)
     VALUES (?, ?, 25, 0, 0, ?)`,
    [homeworld.id, playerId, clockRows[0].game_time_at],
  );

  const [cutterShips] = await connection.execute(
    "SELECT id FROM ships WHERE player_id = ? AND mining_tool = 'laser_cutter' LIMIT 1",
    [playerId],
  );
  if (cutterShips.length > 0) return;

  const [frigateRows] = await connection.execute(
    `SELECT id, base_hp, base_shield, base_attack, base_defense,
            base_cargo, crew_capacity
     FROM ship_classes
     WHERE class_name = 'Frigate'
     LIMIT 1`,
  );
  const frigate = frigateRows[0];
  if (!frigate) throw new Error("Frigate ship class is unavailable");

  await connection.execute(
    `INSERT INTO ships
      (id, player_id, class_id, name, status, location_x, location_y,
       location_name, mining_tool, hp, hp_max, shield, shield_max, attack,
       defense, cargo_capacity, crew_count, built_at)
     VALUES (?, ?, ?, ?, 'docked', ?, ?, ?, 'laser_cutter', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      playerId,
      frigate.id,
      "Pioneer",
      homeworld.orbit_x,
      homeworld.orbit_y,
      homeworld.name,
      frigate.base_hp,
      frigate.base_hp,
      frigate.base_shield,
      frigate.base_shield,
      frigate.base_attack,
      frigate.base_defense,
      frigate.base_cargo,
      frigate.crew_capacity,
      clockRows[0].game_time_at,
    ],
  );
}

export async function ensurePlayerHomeworld(playerId) {
  return withTransaction(async (connection) => {
    const [playerRows] = await connection.execute(
      "SELECT id FROM players WHERE id = ? LIMIT 1 FOR UPDATE",
      [playerId],
    );
    if (playerRows.length === 0) return null;

    const [existing] = await connection.execute(
      `SELECT p.id, p.galaxy_id, p.planet_number, p.name, p.orbit_x, p.orbit_y,
              p.planet_type, p.resource, p.level, p.tier, p.activity
       FROM planets p
       WHERE p.owner_player_id = ?
       LIMIT 1`,
      [playerId],
    );
    if (existing.length > 0) {
      await provisionStartingAssets(connection, playerId, existing[0]);
      return existing[0];
    }

    const homeworld = await allocateHomeworld(connection, playerId);
    await provisionStartingAssets(connection, playerId, homeworld);
    return homeworld;
  });
}
