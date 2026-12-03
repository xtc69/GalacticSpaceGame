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
            planet_type, resource, ore_reserve, level, tier, activity
     FROM planets
     WHERE owner_player_id IS NULL AND ore_reserve > 0
     ORDER BY
       CASE
         WHEN resource = 'Titanium' AND tier = 'safe' AND activity = 'PvE' THEN 0
         WHEN resource IN ('Titanium', 'Helium-3', 'Crystals')
           AND tier = 'safe' AND activity = 'PvE' THEN 1
         WHEN resource IN ('Titanium', 'Helium-3', 'Crystals') THEN 2
         ELSE 3
       END,
       (id < ?) ASC,
       id
     LIMIT 1
     FOR UPDATE`,
    [startingPlanetId],
  );
  const planet = startingCandidates[0];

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
  await connection.execute(
    `DELETE FROM planet_buildings
     WHERE planet_id = ? AND player_id <> ?`,
    [planet.id, playerId],
  );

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
    "SELECT id FROM player_items WHERE player_id = ? AND item_key = 'laser_cutter' LIMIT 1",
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

  const shipId = randomUUID();
  await connection.execute(
    `INSERT INTO ships
      (id, player_id, class_id, name, status, location_x, location_y,
       location_name, location_planet_id, mining_tool, laser_cutter_owned, hp, hp_max, shield, shield_max, attack,
       defense, cargo_capacity, crew_count, fuel, fuel_capacity, built_at)
     VALUES (?, ?, ?, ?, 'docked', ?, ?, ?, ?, 'laser_cutter', TRUE, ?, ?, ?, ?, ?, ?, ?, ?, 1000, 1000, ?)`,
    [
      shipId,
      playerId,
      frigate.id,
      "Pioneer",
      homeworld.orbit_x,
      homeworld.orbit_y,
      homeworld.name,
      homeworld.id,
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
  await connection.execute(
    `INSERT INTO player_items (id, player_id, item_key, equipped_ship_id, legacy_ship_id)
     VALUES (?, ?, 'laser_cutter', ?, ?)`,
    [randomUUID(), playerId, shipId, shipId],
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
