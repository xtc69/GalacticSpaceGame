import { pool } from "../db.js";
import { getGameTimeMultiplier } from "./simulationConfig.js";

export const METRICS_SAMPLE_INTERVAL_MS = 5000;
export const METRICS_MAX_SAMPLES = 1440;

const samples = [];
let lastSampleAt = 0;
let sampling = false;

export function getMetricSamples() {
  return samples.slice();
}

export function clearMetricSamples() {
  samples.length = 0;
}

export function pushMetricSample(sample) {
  samples.push(sample);
  if (samples.length > METRICS_MAX_SAMPLES) samples.splice(0, samples.length - METRICS_MAX_SAMPLES);
}

async function scalar(sql) {
  const [rows] = await pool.execute(sql);
  return rows[0] ?? {};
}

export async function collectMetricSample() {
  const [clock, players, ores, ships, moves, market, wallet, pvp, combat, drops] = await Promise.all([
    scalar("SELECT game_time_at FROM game_clock WHERE id = 1"),
    scalar("SELECT COUNT(*) AS count, COALESCE(SUM(credits), 0) AS credits FROM players"),
    scalar(`SELECT (SELECT COALESCE(SUM(amount), 0) FROM player_resources) AS held,
                   (SELECT COALESCE(SUM(amount), 0) FROM economy_events WHERE event_type = 'mined') AS mined`),
    scalar(`SELECT COUNT(*) AS total,
                   COALESCE(SUM(status = 'building'), 0) AS building,
                   COALESCE(SUM(status = 'docked'), 0) AS docked
            FROM ships`),
    scalar("SELECT COUNT(*) AS moving FROM fleet_movements WHERE status IN ('queued', 'moving')"),
    pool.execute("SELECT resource, price FROM market_prices ORDER BY resource").then(([rows]) => rows),
    scalar(`SELECT COALESCE(SUM(IF(transaction_type = 'sell', total_credits, 0)), 0) AS sold,
                   COALESCE(SUM(IF(transaction_type IN ('buy', 'refuel', 'purchase'), total_credits, 0)), 0) AS spent,
                   COUNT(*) AS count
            FROM wallet_transactions`),
    scalar(`SELECT COUNT(*) AS battles,
                   COALESCE(SUM(status = 'attacker_won'), 0) AS attacker_wins,
                   COALESCE(SUM(status = 'defender_won'), 0) AS defender_wins,
                   COALESCE(SUM(attacker_casualties + defender_casualties), 0) AS casualties,
                   COALESCE(SUM(attacker_rewards + defender_rewards), 0) AS rewards
            FROM pvp_engagements`),
    scalar("SELECT COUNT(*) AS count FROM combat_logs"),
    scalar("SELECT COUNT(*) AS count, COALESCE(SUM(looted_at IS NOT NULL), 0) AS looted FROM pvp_drops"),
  ]);

  const prices = Object.fromEntries(market.map((row) => [row.resource, Number(row.price)]));
  const priceValues = Object.values(prices);
  return {
    at: Date.now(),
    gameTime: clock.game_time_at ? new Date(clock.game_time_at).toISOString() : null,
    speed: getGameTimeMultiplier(),
    players: Number(players.count),
    credits: Number(players.credits),
    oreHeld: Number(ores.held),
    oreMined: Number(ores.mined),
    ships: Number(ships.total),
    shipsBuilding: Number(ships.building),
    shipsDocked: Number(ships.docked),
    shipsMoving: Number(moves.moving),
    prices,
    priceIndex: priceValues.length
      ? priceValues.reduce((sum, value) => sum + value, 0) / priceValues.length
      : 0,
    creditsFromSales: Number(wallet.sold),
    creditsSpent: Number(wallet.spent),
    transactions: Number(wallet.count),
    battles: Number(pvp.battles),
    attackerWins: Number(pvp.attacker_wins),
    defenderWins: Number(pvp.defender_wins),
    casualties: Number(pvp.casualties),
    pvpRewards: Number(pvp.rewards),
    combatEvents: Number(combat.count),
    drops: Number(drops.count),
    dropsLooted: Number(drops.looted),
  };
}

export async function maybeRecordMetricSample(now = Date.now()) {
  if (sampling || now - lastSampleAt < METRICS_SAMPLE_INTERVAL_MS) return;
  sampling = true;
  lastSampleAt = now;
  try {
    pushMetricSample(await collectMetricSample());
  } catch (error) {
    console.error("Failed to record balance metrics:", error);
  } finally {
    sampling = false;
  }
}
