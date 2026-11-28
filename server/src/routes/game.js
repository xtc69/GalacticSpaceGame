import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authMiddleware } from "../auth.js";
import { executeQuery, withTransaction } from "../db.js";
import { ensurePlayerHomeworld } from "../services/homeworld.js";

const router = Router();
router.use(authMiddleware, rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many requests; try again shortly" },
}));

function handleDatabaseError(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ error: "Unable to load game data" });
}

router.get("/me", async (req, res) => {
  try {
    const homeworld = await ensurePlayerHomeworld(req.user.sub);
    if (!homeworld) return res.status(404).json({ error: "Player not found" });

    const players = await executeQuery(
      `SELECT p.id, p.username, p.credits, p.\`rank\`, p.level, p.guild,
              ps.attack, ps.defense, ps.shield, ps.cargo,
              g.id AS galaxy_id, g.name AS galaxy_name, g.map_x, g.map_y,
              h.id AS planet_id, h.planet_number, h.name AS planet_name,
              h.orbit_x, h.orbit_y, h.planet_type, h.resource,
              h.level AS planet_level, h.tier, h.activity
       FROM players p
       LEFT JOIN player_stats ps ON ps.player_id = p.id
       LEFT JOIN planets h ON h.owner_player_id = p.id
       LEFT JOIN galaxies g ON g.id = h.galaxy_id
       WHERE p.id = ?
       LIMIT 1`,
      [req.user.sub],
    );
    const player = players[0];
    if (!player) return res.status(404).json({ error: "Player not found" });

    return res.json({
      id: player.id,
      username: player.username,
      credits: Number(player.credits),
      rank: player.rank,
      level: Number(player.level),
      guild: player.guild,
      stats: {
        attack: Number(player.attack || 0),
        defense: Number(player.defense || 0),
        shield: Number(player.shield || 0),
        cargo: Number(player.cargo || 0),
      },
      homePlanet: {
        id: Number(player.planet_id),
        galaxyId: Number(player.galaxy_id),
        galaxyName: player.galaxy_name,
        name: player.planet_name,
        planetNumber: Number(player.planet_number),
        x: Number(player.orbit_x),
        y: Number(player.orbit_y),
        type: player.planet_type,
        resource: player.resource,
        level: Number(player.planet_level),
        tier: player.tier,
        activity: player.activity,
      },
    });
  } catch (error) {
    if (error.code === "HOMEWORLD_CAPACITY") {
      return res.status(503).json({ error: "The galaxy has no unclaimed starting planets" });
    }
    return handleDatabaseError(res, error, "Failed to load player profile:");
  }
});

router.get("/fleet", async (req, res) => {
  try {
    const ships = await executeQuery(
      `SELECT s.id, s.name, COALESCE(s.location_name, 'Unknown') AS location,
              s.hp, s.hp_max AS hpMax, s.shield, s.status,
              s.speed_rating AS speedRating, s.attack, s.defense,
              s.cargo_capacity AS cargoCapacity, s.crew_count AS crewCount,
              s.design_id AS designId,
              COALESCE(s.design_name, sd.design_name) AS designName,
              COALESCE(s.design_length_m, sd.length_m) AS lengthM,
              COALESCE(s.design_beam_m, sd.beam_m) AS beamM,
              sc.class_name AS className,
              s.mining_tool AS miningTool
       FROM ships s
       LEFT JOIN ship_classes sc ON sc.id = s.class_id
       LEFT JOIN ship_designs sd ON sd.id = s.design_id
       WHERE s.player_id = ?
       ORDER BY s.built_at DESC`,
      [req.user.sub],
    );
    return res.json(ships);
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load player fleet:");
  }
});

router.get("/mining", async (req, res) => {
  try {
    const homeworld = await ensurePlayerHomeworld(req.user.sub);
    if (!homeworld) return res.status(404).json({ error: "Player not found" });

    let [mining] = await executeQuery(
      `SELECT p.name AS planetName, p.resource, p.orbit_x, p.orbit_y,
              pm.workers_available AS workersAvailable,
              pm.workers_assigned AS workersAssigned,
              pm.ore_mined AS oreMined,
              EXISTS (
                SELECT 1 FROM ships s
                WHERE s.player_id = pm.player_id
                  AND s.location_name = p.name
                  AND ABS(s.location_x - p.orbit_x) < 0.01
                  AND ABS(s.location_y - p.orbit_y) < 0.01
                  AND s.status IN ('docked', 'idle')
                  AND s.mining_tool = 'laser_cutter'
              ) AS cutterAvailable
       FROM planets p
       JOIN planet_mining pm ON pm.planet_id = p.id
       WHERE p.owner_player_id = ?
       LIMIT 1`,
      [req.user.sub],
    );

    if (!mining) {
      await withTransaction(async (connection) => {
        const [clockRows] = await connection.execute(
          "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
        );
        if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
        await connection.execute(
          `INSERT IGNORE INTO planet_mining
            (planet_id, player_id, workers_available, workers_assigned, ore_mined, last_cycle_at)
           VALUES (?, ?, 25, 0, 0, ?)`,
          [homeworld.id, req.user.sub, clockRows[0].game_time_at],
        );
      });
      [mining] = await executeQuery(
        `SELECT p.name AS planetName, p.resource, p.orbit_x, p.orbit_y,
                pm.workers_available AS workersAvailable,
                pm.workers_assigned AS workersAssigned,
                pm.ore_mined AS oreMined,
                EXISTS (
                  SELECT 1 FROM ships s
                  WHERE s.player_id = pm.player_id
                    AND s.location_name = p.name
                    AND ABS(s.location_x - p.orbit_x) < 0.01
                    AND ABS(s.location_y - p.orbit_y) < 0.01
                    AND s.status IN ('docked', 'idle')
                    AND s.mining_tool = 'laser_cutter'
                ) AS cutterAvailable
         FROM planets p
         JOIN planet_mining pm ON pm.planet_id = p.id
         WHERE p.owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      );
    }

    return res.json({
      planetName: mining.planetName,
      resource: mining.resource,
      workersAvailable: Number(mining.workersAvailable),
      workersAssigned: Number(mining.workersAssigned),
      oreMined: Number(mining.oreMined),
      cutterAvailable: Boolean(Number(mining.cutterAvailable)),
      orePerCycle: Number(mining.workersAssigned),
      cycleSeconds: 10,
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load homeworld mining status:");
  }
});

function parsePlanetCoordinates(galaxyId, planetNumber) {
  const parsedGalaxyId = Number(galaxyId);
  const parsedPlanetNumber = Number(planetNumber);
  if (
    !Number.isInteger(parsedGalaxyId) ||
    parsedGalaxyId < 1 ||
    parsedGalaxyId > 1200 ||
    !Number.isInteger(parsedPlanetNumber) ||
    parsedPlanetNumber < 1 ||
    parsedPlanetNumber > 10
  ) {
    return null;
  }
  return { galaxyId: parsedGalaxyId, planetNumber: parsedPlanetNumber };
}

async function readPlanetMiningStatus(playerId, galaxyId, planetNumber) {
  const [rows] = await executeQuery(
    `SELECT p.id AS planetId, p.name AS planetName, p.resource,
            p.ore_reserve AS oreReserve,
            COALESCE(pm.workers_available, 25) AS workersAvailable,
            COALESCE(pm.workers_assigned, 0) AS workersAssigned,
            COALESCE(pm.ore_mined, 0) AS oreMined,
            EXISTS (
              SELECT 1 FROM ships s
              WHERE s.player_id = ?
                AND s.location_name = p.name
                AND ABS(s.location_x - p.orbit_x) < 0.01
                AND ABS(s.location_y - p.orbit_y) < 0.01
                AND s.status IN ('docked', 'idle')
                AND s.mining_tool = 'laser_cutter'
            ) AS cutterAvailable
     FROM planets p
     LEFT JOIN planet_mining pm
       ON pm.planet_id = p.id AND pm.player_id = ?
     WHERE p.galaxy_id = ? AND p.planet_number = ?
     LIMIT 1`,
    [playerId, playerId, galaxyId, planetNumber],
  );
  return rows[0] ?? null;
}

router.get("/mining/planet/:galaxyId/:planetNumber", async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  try {
    const mining = await readPlanetMiningStatus(
      req.user.sub,
      coordinates.galaxyId,
      coordinates.planetNumber,
    );
    if (!mining) return res.status(404).json({ error: "Planet not found" });
    return res.json({
      planetId: Number(mining.planetId),
      planetName: mining.planetName,
      resource: mining.resource,
      oreReserve: Number(mining.oreReserve),
      mineable: Number(mining.oreReserve) > 0,
      workersAvailable: Number(mining.workersAvailable),
      workersAssigned: Number(mining.workersAssigned),
      oreMined: Number(mining.oreMined),
      cutterAvailable: Boolean(Number(mining.cutterAvailable)),
      orePerCycle: Number(mining.workersAssigned),
      cycleSeconds: 10,
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load planet mining status:");
  }
});

router.put("/mining/planet/:galaxyId/:planetNumber/workers", async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  const workersAssigned = req.body?.workersAssigned;
  if (!Number.isSafeInteger(workersAssigned) || workersAssigned < 0) {
    return res.status(400).json({ error: "workersAssigned must be a non-negative whole number" });
  }

  try {
    const result = await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");

      const [planetRows] = await connection.execute(
        `SELECT id, name, orbit_x, orbit_y, ore_reserve
         FROM planets
         WHERE galaxy_id = ? AND planet_number = ?
         LIMIT 1
         FOR UPDATE`,
        [coordinates.galaxyId, coordinates.planetNumber],
      );
      const planet = planetRows[0];
      if (!planet) throw Object.assign(new Error("Planet not found"), { status: 404 });
      if (Number(planet.ore_reserve) <= 0 && workersAssigned > 0) {
        throw Object.assign(new Error("This planet has no remaining mineable ore"), { status: 409 });
      }

      const [miningRows] = await connection.execute(
        `SELECT workers_available
         FROM planet_mining
         WHERE planet_id = ? AND player_id = ?
         FOR UPDATE`,
        [planet.id, req.user.sub],
      );
      const workersAvailable = miningRows.length > 0
        ? Number(miningRows[0].workers_available)
        : 25;
      if (workersAssigned > workersAvailable) {
        throw Object.assign(
          new Error(`You only have ${workersAvailable} available workers for this planet`),
          { status: 400 },
        );
      }

      const [cutterRows] = await connection.execute(
        `SELECT id FROM ships
         WHERE player_id = ? AND location_name = ?
           AND ABS(location_x - ?) < 0.01
           AND ABS(location_y - ?) < 0.01
           AND status IN ('docked', 'idle')
           AND mining_tool = 'laser_cutter'
         LIMIT 1`,
        [req.user.sub, planet.name, planet.orbit_x, planet.orbit_y],
      );
      if (workersAssigned > 0 && cutterRows.length === 0) {
        throw Object.assign(
          new Error("Dock a Frigate with a laser cutter at this planet before starting mining"),
          { status: 409 },
        );
      }

      await connection.execute(
        `INSERT INTO planet_mining
          (planet_id, player_id, workers_available, workers_assigned, ore_mined, last_cycle_at)
         VALUES (?, ?, ?, ?, 0, ?)
         ON DUPLICATE KEY UPDATE
           workers_assigned = VALUES(workers_assigned),
           last_cycle_at = VALUES(last_cycle_at)`,
        [
          planet.id,
          req.user.sub,
          workersAvailable,
          workersAssigned,
          clockRows[0].game_time_at,
        ],
      );
      return { planetId: Number(planet.id), workersAssigned };
    });

    const io = req.app.get("io");
    if (!io) throw new Error("Socket.IO server is not configured");
    io.to(req.user.sub).emit("fleet:update", { resources: ["mining"] });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to assign planet mining workers:");
  }
});

router.put("/mining/workers", async (req, res) => {
  const workersAssigned = req.body?.workersAssigned;
  if (!Number.isSafeInteger(workersAssigned) || workersAssigned < 0) {
    return res.status(400).json({ error: "workersAssigned must be a non-negative whole number" });
  }

  try {
    const result = await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
      const [homeworlds] = await connection.execute(
        `SELECT p.id, p.name, p.orbit_x, p.orbit_y
         FROM planets p
         WHERE p.owner_player_id = ?
         LIMIT 1
         FOR UPDATE`,
        [req.user.sub],
      );
      const homeworld = homeworlds[0];
      if (!homeworld) throw Object.assign(new Error("Home planet is not assigned"), { status: 404 });

      const [miningRows] = await connection.execute(
        `SELECT workers_available
         FROM planet_mining
         WHERE planet_id = ? AND player_id = ?
         FOR UPDATE`,
        [homeworld.id, req.user.sub],
      );
      let workersAvailable = 25;
      if (miningRows.length === 0) {
        await connection.execute(
          `INSERT INTO planet_mining
            (planet_id, player_id, workers_available, workers_assigned, ore_mined, last_cycle_at)
           VALUES (?, ?, 25, 0, 0, ?)`,
          [homeworld.id, req.user.sub, clockRows[0].game_time_at],
        );
      } else {
        workersAvailable = Number(miningRows[0].workers_available);
      }
      if (workersAssigned > workersAvailable) {
        throw Object.assign(
          new Error(`You only have ${workersAvailable} available workers`),
          { status: 400 },
        );
      }

      const [cutterRows] = await connection.execute(
        `SELECT id FROM ships
         WHERE player_id = ? AND location_name = ?
           AND ABS(location_x - ?) < 0.01
           AND ABS(location_y - ?) < 0.01
           AND status IN ('docked', 'idle')
           AND mining_tool = 'laser_cutter'
         LIMIT 1`,
        [req.user.sub, homeworld.name, homeworld.orbit_x, homeworld.orbit_y],
      );
      if (workersAssigned > 0 && cutterRows.length === 0) {
        throw Object.assign(
          new Error("A Frigate with a laser cutter must be docked at your home planet to mine"),
          { status: 409 },
        );
      }

      await connection.execute(
        `UPDATE planet_mining
         SET workers_assigned = ?, last_cycle_at = ?
         WHERE planet_id = ? AND player_id = ?`,
        [workersAssigned, clockRows[0].game_time_at, homeworld.id, req.user.sub],
      );
      return { planetId: homeworld.id, workersAssigned };
    });

    const io = req.app.get("io");
    if (!io) throw new Error("Socket.IO server is not configured");
    io.to(req.user.sub).emit("fleet:update", { resources: ["mining"] });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to update homeworld mining workers:");
  }
});

router.get("/combat-log", async (req, res) => {
  try {
    const events = await executeQuery(
      `SELECT c.id, UNIX_TIMESTAMP(c.event_date) * 1000 AS event_time,
              c.outcome, c.damage_dealt, p.username AS opponent
       FROM combat_logs c
       LEFT JOIN players p ON p.id = c.opponent_id
       WHERE c.player_id = ?
       ORDER BY c.event_date DESC
       LIMIT 20`,
      [req.user.sub],
    );
    return res.json(events.map((event) => ({
      id: String(event.id),
      time: Number(event.event_time),
      message: event.opponent
        ? `Battle against ${event.opponent}: ${event.damage_dealt || 0} damage dealt`
        : `Battle report: ${event.damage_dealt || 0} damage dealt`,
      outcome: event.outcome || "unknown",
    })));
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load combat log:");
  }
});

router.get("/economy", async (_req, res) => {
  try {
    const prices = await executeQuery(
      `SELECT resource, price, change_amount AS \`change\`, supply
       FROM market_prices
       ORDER BY resource`,
    );
    return res.json(prices.map((entry) => ({
      resource: entry.resource,
      price: Number(entry.price),
      change: Number(entry.change),
      supply: entry.supply,
    })));
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load market prices:");
  }
});

export default router;
