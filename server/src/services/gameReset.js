import { seedGalaxy, withTransaction } from "../db.js";
import {
  allocateHomeworld,
  provisionStartingAssets,
} from "./homeworld.js";
import { STARTING_PLAYER_PROFILE } from "./experience.js";

export async function resetAllPlayerProgress() {
  return withTransaction(async (connection) => {
    const [clockRows] = await connection.execute(
      "SELECT id FROM game_clock WHERE id = 1 FOR UPDATE",
    );
    if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
    const [players] = await connection.execute(
      "SELECT id FROM players ORDER BY created_at, id FOR UPDATE",
    );

    await connection.execute("DELETE FROM fleet_movements");
    await connection.execute("DELETE FROM pvp_engagements");
    await connection.execute("DELETE FROM nearby_players");
    await connection.execute("DELETE FROM combat_logs");
    await connection.execute("DELETE FROM economy_events");
    await connection.execute("DELETE FROM wallet_transactions");
    await connection.execute("DELETE FROM player_resources");
    await connection.execute("DELETE FROM reports");
    await connection.execute("DELETE FROM player_surveyed_systems");
    await connection.execute("DELETE FROM player_explored_systems");
    await connection.execute("DELETE FROM player_research_queue");
    await connection.execute("DELETE FROM player_research");
    await connection.execute("DELETE FROM planet_buildings");
    await connection.execute("DELETE FROM player_mining_targets");
    await connection.execute("DELETE FROM planet_rock_scans");
    await connection.execute("DELETE FROM planet_rocks");
    await connection.execute("DELETE FROM planet_mining");
    await connection.execute("DELETE FROM fleet_ships");
    await connection.execute("DELETE FROM pvp_drops");
    await connection.execute("DELETE FROM ship_inventory");
    await connection.execute("DELETE FROM player_items");
    await connection.execute("DELETE FROM ships");
    await connection.execute("DELETE FROM ship_designs");
    await connection.execute("DELETE FROM fleets");
    await connection.execute("UPDATE planets SET owner_player_id = NULL");
    await seedGalaxy(connection, { restoreOreReserves: true });

    await connection.execute(
      `UPDATE players
       SET credits = ?, \`rank\` = ?, level = ?, experience_points = ?, guild = ?`,
      [
        STARTING_PLAYER_PROFILE.credits,
        STARTING_PLAYER_PROFILE.rank,
        STARTING_PLAYER_PROFILE.level,
        STARTING_PLAYER_PROFILE.experiencePoints,
        STARTING_PLAYER_PROFILE.guild,
      ],
    );
    await connection.execute(
      `INSERT IGNORE INTO player_stats (player_id, attack, defense, shield, cargo)
       SELECT id, ?, ?, ?, ? FROM players`,
      [
        STARTING_PLAYER_PROFILE.stats.attack,
        STARTING_PLAYER_PROFILE.stats.defense,
        STARTING_PLAYER_PROFILE.stats.shield,
        STARTING_PLAYER_PROFILE.stats.cargo,
      ],
    );
    await connection.execute(
      `UPDATE player_stats
       SET attack = ?, defense = ?, shield = ?, cargo = ?`,
      [
        STARTING_PLAYER_PROFILE.stats.attack,
        STARTING_PLAYER_PROFILE.stats.defense,
        STARTING_PLAYER_PROFILE.stats.shield,
        STARTING_PLAYER_PROFILE.stats.cargo,
      ],
    );
    await connection.execute(`
      UPDATE market_prices
      SET price = CASE resource
           WHEN 'Titanium' THEN 42.50
           WHEN 'Helium-3' THEN 68.00
           WHEN 'Crystals' THEN 125.00
           WHEN 'Dark matter' THEN 980.00
           WHEN 'Aetherite' THEN 55.00
           WHEN 'Cindrium' THEN 80.00
           WHEN 'Luminite' THEN 150.00
           WHEN 'Vesperite' THEN 250.00
           WHEN 'Voidstone' THEN 650.00
            WHEN 'Titanium Ore' THEN 42.50
            WHEN 'Drinking Water' THEN 3.10
            WHEN 'Antimatter' THEN 980.00
            WHEN 'Fine Rations' THEN 12.40
            WHEN 'Exosuit' THEN 210.00
            WHEN 'Workwear' THEN 18.70
            ELSE price
          END,
          change_amount = CASE resource
            WHEN 'Titanium' THEN 1.20
            WHEN 'Helium-3' THEN 0.85
            WHEN 'Crystals' THEN -0.75
            WHEN 'Dark matter' THEN 6.80
            WHEN 'Titanium Ore' THEN 1.20
            WHEN 'Drinking Water' THEN -0.40
            WHEN 'Antimatter' THEN 6.80
            WHEN 'Fine Rations' THEN 0.20
            WHEN 'Exosuit' THEN -2.10
            WHEN 'Workwear' THEN 0.60
            ELSE 0
          END
    `);
    await connection.execute(`
      UPDATE game_clock
      SET last_tick_at = UTC_TIMESTAMP(3),
          game_time_at = UTC_TIMESTAMP(3),
          last_market_tick_at = UTC_TIMESTAMP(3)
      WHERE id = 1
    `);

    for (const { id } of players) {
      const homeworld = await allocateHomeworld(connection, id);
      await provisionStartingAssets(connection, id, homeworld);
    }

    return { playersReset: players.length };
  });
}
