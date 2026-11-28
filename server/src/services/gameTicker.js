import { pool } from "../db.js";
import {
  GAME_TIME_MULTIPLIER,
  TICK_INTERVAL_MS,
  getSimulationStatus,
} from "./simulationConfig.js";

const MARKET_INTERVAL_SECONDS = 5;

let timer = null;
let tickInProgress = false;

async function runTick(io) {
  const connection = await pool.getConnection();
  let changedPlayers = [];
  let changedMiningPlayers = [];
  let market = null;

  try {
    await connection.beginTransaction();

    const [clockRows] = await connection.execute(`
      SELECT
        TIMESTAMPADD(MICROSECOND, ?, last_tick_at) <= UTC_TIMESTAMP(3) AS tick_due,
        GREATEST(
          1,
          TIMESTAMPDIFF(MICROSECOND, last_tick_at, UTC_TIMESTAMP(3))
        ) AS elapsed_real_us,
        game_time_at,
        last_market_tick_at
      FROM game_clock
      WHERE id = 1
      FOR UPDATE
    `, [Math.round(TICK_INTERVAL_MS * 1000)]);
    const clock = clockRows[0];
    if (!clock || !Number(clock.tick_due)) {
      await connection.rollback();
      return;
    }

    const elapsedGameMicroseconds = Math.max(
      1,
      Math.floor(Number(clock.elapsed_real_us) * GAME_TIME_MULTIPLIER),
    );
    const [gameTimeRows] = await connection.execute(
      `SELECT TIMESTAMPADD(MICROSECOND, ?, ?) AS next_game_time,
              ? <= TIMESTAMPADD(MICROSECOND, ?, ?) - INTERVAL ? SECOND AS market_due`,
      [
        elapsedGameMicroseconds,
        clock.game_time_at,
        clock.last_market_tick_at,
        elapsedGameMicroseconds,
        clock.game_time_at,
        MARKET_INTERVAL_SECONDS,
      ],
    );
    const nextGameTime = gameTimeRows[0].next_game_time;
    const marketDue = Boolean(Number(gameTimeRows[0].market_due));
    await connection.execute(`
      UPDATE game_clock
      SET last_tick_at = UTC_TIMESTAMP(3),
          game_time_at = TIMESTAMPADD(MICROSECOND, ?, game_time_at),
          last_market_tick_at = IF(?, ?, last_market_tick_at)
      WHERE id = 1
    `, [elapsedGameMicroseconds, marketDue ? 1 : 0, nextGameTime]);

    const [buildRows] = await connection.execute(`
      SELECT id, player_id
      FROM ships
      WHERE status = 'building' AND built_at <= ?
    `, [nextGameTime]);
    if (buildRows.length > 0) {
      await connection.execute(`
        UPDATE ships
        SET status = 'docked'
        WHERE status = 'building' AND built_at <= ?
      `, [nextGameTime]);
      changedPlayers.push(...buildRows.map(({ player_id }) => player_id));
    }

    const [movementRows] = await connection.execute(`
      SELECT m.id, m.player_id, m.ship_id, s.mining_tool
      FROM fleet_movements m
      LEFT JOIN ships s ON s.id = m.ship_id
      WHERE m.status IN ('queued', 'moving')
        AND m.ship_id IS NOT NULL
        AND m.estimated_arrival IS NOT NULL
        AND m.estimated_arrival <= ?
    `, [nextGameTime]);
    if (movementRows.length > 0) {
      await connection.execute(`
        UPDATE ships s
        JOIN fleet_movements m ON m.ship_id = s.id
        SET s.location_x = m.destination_x,
            s.location_y = m.destination_y,
            s.location_name = m.destination_name,
            s.destination_x = NULL,
            s.destination_y = NULL,
            s.destination_name = NULL,
            s.status = 'idle'
        WHERE m.status IN ('queued', 'moving')
          AND m.estimated_arrival IS NOT NULL
          AND m.estimated_arrival <= ?
      `, [nextGameTime]);
      await connection.execute(`
        UPDATE fleet_movements
        SET status = 'arrived'
        WHERE status IN ('queued', 'moving')
          AND estimated_arrival IS NOT NULL
          AND estimated_arrival <= ?
      `, [nextGameTime]);
      changedPlayers.push(...movementRows.map(({ player_id }) => player_id));
      changedMiningPlayers.push(...movementRows.map(({ player_id }) => player_id));
      for (const movement of movementRows) {
        if (movement.mining_tool !== "laser_cutter") continue;
        await connection.execute(
          `UPDATE planet_mining pm
           JOIN planets p ON p.id = pm.planet_id
           JOIN ships s ON s.id = ? AND s.player_id = pm.player_id
           SET pm.last_cycle_at = ?
           WHERE pm.player_id = ?
             AND s.mining_tool = 'laser_cutter'
             AND s.location_name = p.name
             AND ABS(s.location_x - p.orbit_x) < 0.01
             AND ABS(s.location_y - p.orbit_y) < 0.01`,
          [movement.ship_id, nextGameTime, movement.player_id],
        );
      }
    }

    const [miningRows] = await connection.execute(
      `SELECT pm.planet_id, pm.player_id, pm.workers_assigned,
              FLOOR(TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, ?) / 10000000) AS completed_cycles,
              EXISTS (
                SELECT 1
                FROM ships s
                JOIN planets p ON p.id = pm.planet_id
                WHERE s.player_id = pm.player_id
                  AND s.location_name = p.name
                  AND ABS(s.location_x - p.orbit_x) < 0.01
                  AND ABS(s.location_y - p.orbit_y) < 0.01
                  AND s.status IN ('docked', 'idle')
                  AND s.mining_tool = 'laser_cutter'
              ) AS cutter_present
       FROM planet_mining pm
       WHERE pm.workers_assigned > 0 AND pm.last_cycle_at < ?
       FOR UPDATE`,
      [nextGameTime, nextGameTime],
    );
    for (const mining of miningRows) {
      const completedCycles = Math.max(0, Math.floor(Number(mining.completed_cycles)));
      if (!Number(mining.cutter_present)) {
        await connection.execute(
          `UPDATE planet_mining
           SET last_cycle_at = ?
           WHERE planet_id = ? AND player_id = ?`,
          [nextGameTime, mining.planet_id, mining.player_id],
        );
        continue;
      }
      if (completedCycles === 0) continue;
      const [planetRows] = await connection.execute(
        "SELECT ore_reserve FROM planets WHERE id = ? FOR UPDATE",
        [mining.planet_id],
      );
      const oreReserve = Number(planetRows[0]?.ore_reserve ?? 0);
      const requestedOre = completedCycles * Number(mining.workers_assigned);
      const producedOre = Math.min(requestedOre, oreReserve);
      if (producedOre > 0) {
        await connection.execute(
          `UPDATE planets
           SET ore_reserve = ore_reserve - ?
           WHERE id = ? AND ore_reserve >= ?`,
          [producedOre, mining.planet_id, producedOre],
        );
      }
      await connection.execute(
        `UPDATE planet_mining
         SET last_cycle_at = TIMESTAMPADD(SECOND, ?, last_cycle_at),
             ore_mined = ore_mined + ?,
             workers_assigned = IF(? = 0, 0, workers_assigned)
         WHERE planet_id = ? AND player_id = ?`,
        [
          completedCycles * 10,
          producedOre,
          oreReserve - producedOre,
          mining.planet_id,
          mining.player_id,
        ],
      );
      if (producedOre > 0) changedMiningPlayers.push(mining.player_id);
    }

    if (marketDue) {
      const [marketRows] = await connection.execute(`
        SELECT resource, price, supply
        FROM market_prices
        ORDER BY resource
      `);
      market = marketRows.map((entry) => {
        const price = Number(entry.price);
        const delta = (Math.random() - 0.5) * price * 0.02;
        return {
          resource: entry.resource,
          price: Math.max(0.1, Number((price + delta).toFixed(2))),
          change: Number(delta.toFixed(2)),
          supply: entry.supply,
        };
      });

      for (const entry of market) {
        await connection.execute(
          `UPDATE market_prices
           SET price = ?, change_amount = ?
           WHERE resource = ?`,
          [entry.price, entry.change, entry.resource],
        );
      }
    }

    await connection.commit();
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error("Failed to roll back game tick:", rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }

  for (const playerId of new Set(changedPlayers)) {
    io.to(playerId).emit("fleet:update", { resources: ["ships"] });
  }
  for (const playerId of new Set(changedMiningPlayers)) {
    io.to(playerId).emit("fleet:update", { resources: ["mining"] });
  }
  if (market) io.emit("economy:update", market);
  return true;
}

export function startGameTicker(io) {
  if (timer) return;

  timer = setInterval(() => {
    if (tickInProgress) return;
    tickInProgress = true;
    runTick(io)
      .then((tickCompleted) => {
        if (!tickCompleted) return;
        io.emit("simulation:status", getSimulationStatus());
      })
      .catch((error) => console.error("Game tick failed:", error))
      .finally(() => {
        tickInProgress = false;
      });
  }, TICK_INTERVAL_MS);
  timer.unref();
}

export function stopGameTicker() {
  if (timer) clearInterval(timer);
  timer = null;
}
