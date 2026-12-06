import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authMiddleware, isAdminUser, requireAdmin } from "../auth.js";
import { executeQuery, GALAXY_COUNT, withTransaction } from "../db.js";
import { ensurePlayerHomeworld } from "../services/homeworld.js";
import { resetAllPlayerProgress } from "../services/gameReset.js";
import { awardExperience } from "../services/experience.js";
import {
  GAME_TIME_MULTIPLIERS,
  getGameTimeMultiplier,
  getSimulationStatus,
  resetGameClock,
  resetGameTimeMultiplier,
  setGameTimeMultiplier,
} from "../services/simulationConfig.js";
import {
  METRICS_SAMPLE_INTERVAL_MS,
  clearMetricSamples,
  collectMetricSample,
  getMetricSamples,
  pushMetricSample,
} from "../services/balanceMetrics.js";
import { resetServerRuntime } from "../services/serverRuntime.js";
import { RESEARCH_DEFINITIONS } from "../services/researchCatalog.js";
import { finishDueResearch } from "../services/researchProgress.js";
import { miningCycleSeconds } from "../services/miningCycle.js";
import { canMineOre, initializePlanetRocks, ROCK_KM_PER_UNIT } from "../services/miningRocks.js";

const router = Router();
const RESEARCH_DISCIPLINES = new Map(RESEARCH_DEFINITIONS.map((definition) => [definition.id, definition]));
const SCANNING_RESEARCH = ["scanning_1", "scanning_2", "scanning_3"];
const SCAN_RANGES_LY = [8, 18, 40];
const explorationScanLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many system scans; try again shortly" },
});
const TRADEABLE_RESOURCES = new Set([
  "Titanium", "Helium-3", "Crystals", "Dark matter",
  "Aetherite", "Cindrium", "Luminite", "Vesperite", "Voidstone",
]);
const FUEL_PRICE = 1;
router.use(authMiddleware, rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many requests; try again shortly" },
}));

router.post("/admin/reset-progress", requireAdmin, async (req, res) => {
  const io = req.app.get("io");
  if (!io) return res.status(500).json({ error: "Socket.IO server is not configured" });
  try {
    const result = await resetAllPlayerProgress();
    resetServerRuntime();
    resetGameTimeMultiplier();
    resetGameClock();
    clearMetricSamples();
    io.emit("simulation:status", getSimulationStatus());
    io.emit("game:reset");
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error("Failed to reset shared game progress:", error);
    if (error.code === "HOMEWORLD_CAPACITY") {
      return res.status(503).json({ error: "Not enough mineable planets to reset all player homeworlds" });
    }
    return res.status(500).json({ error: "Unable to reset shared game progress" });
  }
});

router.put("/admin/simulation-speed", requireAdmin, (req, res) => {
  const multiplier = Number(req.body?.timeMultiplier);
  if (!setGameTimeMultiplier(multiplier)) {
    return res.status(400).json({ error: `Time multiplier must be one of ${GAME_TIME_MULTIPLIERS.join(", ")}` });
  }

  const status = getSimulationStatus();
  req.app.get("io").emit("simulation:status", status);
  return res.json({ timeMultiplier: getGameTimeMultiplier() });
});

router.get("/admin/metrics", requireAdmin, async (_req, res) => {
  try {
    if (getMetricSamples().length === 0) pushMetricSample(await collectMetricSample());
    return res.json({
      intervalMs: METRICS_SAMPLE_INTERVAL_MS,
      speeds: GAME_TIME_MULTIPLIERS,
      samples: getMetricSamples(),
    });
  } catch (error) {
    console.error("Failed to load balance metrics:", error);
    return res.status(500).json({ error: "Unable to load balance metrics" });
  }
});

router.get("/ore-stock", async (req, res) => {
  try {
    const rows = await executeQuery(
      `SELECT o.resource, COALESCE(h.amount, 0) AS held, COALESCE(m.mined, 0) AS mined
       FROM (
         SELECT resource FROM player_resources WHERE player_id = ?
         UNION
         SELECT p.resource FROM planet_mining pm JOIN planets p ON p.id = pm.planet_id
         WHERE pm.player_id = ? AND pm.ore_mined > 0
       ) o
       LEFT JOIN player_resources h ON h.player_id = ? AND h.resource = o.resource
       LEFT JOIN (
         SELECT p.resource, SUM(pm.ore_mined) AS mined
         FROM planet_mining pm JOIN planets p ON p.id = pm.planet_id
         WHERE pm.player_id = ?
         GROUP BY p.resource
       ) m ON m.resource = o.resource
       ORDER BY o.resource`,
      [req.user.sub, req.user.sub, req.user.sub, req.user.sub],
    );
    return res.json({
      ores: rows.map((row) => ({
        resource: row.resource,
        held: Number(row.held),
        mined: Number(row.mined),
      })),
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load ore stock:");
  }
});

function handleDatabaseError(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ error: "Unable to load game data" });
}

router.get("/me", async (req, res) => {
  try {
    const homeworld = await ensurePlayerHomeworld(req.user.sub);
    if (!homeworld) return res.status(404).json({ error: "Player not found" });

    const players = await executeQuery(
      `SELECT p.id, p.username, p.credits, p.\`rank\`, p.level,
              p.experience_points, p.guild,
              p.created_at AS account_created_at,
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
      accountCreatedAt: new Date(player.account_created_at).toISOString(),
      credits: Number(player.credits),
      rank: player.rank,
      level: Number(player.level),
      experiencePoints: Number(player.experience_points),
      guild: player.guild,
      isAdmin: isAdminUser({ username: player.username }),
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

router.get("/exploration", async (req, res) => {
  try {
    const [systems, surveyedSystems] = await Promise.all([
      executeQuery(
        `SELECT galaxy_id AS galaxyId
         FROM player_surveyed_systems
         WHERE player_id = ?
         UNION
         SELECT galaxy_id AS galaxyId
         FROM planets
         WHERE owner_player_id = ?
         ORDER BY galaxyId`,
        [req.user.sub, req.user.sub],
      ),
      executeQuery(
        `SELECT galaxy_id AS galaxyId
          FROM player_surveyed_systems
          WHERE player_id = ?
          ORDER BY galaxyId`,
        [req.user.sub],
      ),
    ]);
    return res.json({
      galaxyIds: systems.map((row) => Number(row.galaxyId)),
      surveyedGalaxyIds: surveyedSystems.map((row) => Number(row.galaxyId)),
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load player exploration:");
  }
});

router.get("/exploration/minerals", async (req, res) => {
  try {
    const planets = await executeQuery(
      `SELECT p.galaxy_id AS galaxyId, p.planet_number AS planetNumber, p.name, p.resource,
              p.orbit_x AS x, p.orbit_y AS y,
              p.planet_type AS planetType, p.tier, g.star_type AS galaxyType
       FROM planets p
       JOIN galaxies g ON g.id = p.galaxy_id
       WHERE p.owner_player_id = ?
          OR EXISTS (
            SELECT 1 FROM player_surveyed_systems ps
            WHERE ps.player_id = ? AND ps.galaxy_id = p.galaxy_id
          )
       ORDER BY p.galaxy_id, p.planet_number`,
      [req.user.sub, req.user.sub],
    );
    return res.json(planets.map((planet) => ({
      galaxyId: Number(planet.galaxyId),
      planetNumber: Number(planet.planetNumber),
      x: Number(planet.x),
      y: Number(planet.y),
      name: planet.name,
      resource: planet.resource,
      planetType: planet.planetType,
      tier: planet.tier,
      galaxyType: planet.galaxyType,
    })));
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load surveyed planet minerals:");
  }
});

router.post("/exploration/scan", explorationScanLimit, async (req, res) => {
  try {
    const result = await withTransaction(async (connection) => {
      const [homeworlds] = await connection.execute(
        `SELECT galaxy_id AS galaxyId
         FROM planets
         WHERE owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      );
      if (homeworlds.length === 0) {
        throw Object.assign(new Error("A homeworld is required before scanning systems"), { status: 409 });
      }

      const homeGalaxyId = Number(homeworlds[0].galaxyId);
      const [researchRows] = await connection.execute(
        `SELECT research_id AS researchId
         FROM player_research
         WHERE player_id = ? AND research_id IN (?, ?, ?)`,
        [req.user.sub, ...SCANNING_RESEARCH],
      );
      const researchIds = new Set(researchRows.map(({ researchId }) => researchId));
      const completedTiers = SCANNING_RESEARCH.filter((id) => researchIds.has(id)).length;
      const scanRange = SCAN_RANGES_LY[Math.min(completedTiers, SCAN_RANGES_LY.length - 1)];
      const [homeSurveyRows] = await connection.execute(
        `SELECT 1
         FROM player_surveyed_systems
         WHERE player_id = ? AND galaxy_id = ?
         LIMIT 1`,
        [req.user.sub, homeGalaxyId],
      );

      let discoveredGalaxy = null;
      let scannedGalaxyId;
      let surveyedHomeSystem = false;
      let newlyDiscoveredWorlds = 0;
      if (homeSurveyRows.length === 0) {
        scannedGalaxyId = homeGalaxyId;
        surveyedHomeSystem = true;
        newlyDiscoveredWorlds = 9;
      } else {
        const [origins] = await connection.execute(
          `SELECT DISTINCT g.map_x, g.map_y
           FROM galaxies g
           LEFT JOIN player_surveyed_systems e
             ON e.galaxy_id = g.id AND e.player_id = ?
           WHERE g.id = ? OR e.player_id IS NOT NULL`,
          [req.user.sub, homeGalaxyId],
        );
        const [candidates] = await connection.execute(
          `SELECT g.id, g.name, g.map_x, g.map_y
           FROM galaxies g
           WHERE g.id <> ?
             AND NOT EXISTS (
               SELECT 1 FROM player_surveyed_systems e
               WHERE e.player_id = ? AND e.galaxy_id = g.id
             )`,
          [homeGalaxyId, req.user.sub],
        );
        const nearest = candidates
          .map((candidate) => ({
            ...candidate,
            distanceLy: Math.min(...origins.map((origin) => (
              Math.hypot(
                Number(candidate.map_x) - Number(origin.map_x),
                Number(candidate.map_y) - Number(origin.map_y),
              ) * 65 / 94
            ))),
          }))
          .filter((candidate) => candidate.distanceLy <= scanRange)
          .sort((first, second) => first.distanceLy - second.distanceLy)[0];

        if (!nearest) {
          throw Object.assign(
            new Error(`No undiscovered systems within ${scanRange} light-years. Research scanning to expand your range.`),
            { status: 409 },
          );
        }

        discoveredGalaxy = { id: Number(nearest.id), name: nearest.name };
        scannedGalaxyId = Number(nearest.id);
        const [worldCounts] = await connection.execute(
          "SELECT COUNT(*) AS worldCount FROM planets WHERE galaxy_id = ?",
          [nearest.id],
        );
        newlyDiscoveredWorlds = Number(worldCounts[0]?.worldCount ?? 0);
      }

      await connection.execute(
        `INSERT IGNORE INTO player_explored_systems (player_id, galaxy_id)
         VALUES (?, ?)`,
        [req.user.sub, scannedGalaxyId],
      );
      const [surveyInsert] = await connection.execute(
        `INSERT IGNORE INTO player_surveyed_systems (player_id, galaxy_id)
         VALUES (?, ?)`,
        [req.user.sub, scannedGalaxyId],
      );
      const experienceAwarded = surveyInsert.affectedRows === 1
        ? await awardExperience(connection, req.user.sub, "exploration")
        : 0;
      const [systems] = await connection.execute(
        `SELECT galaxy_id AS galaxyId
         FROM player_surveyed_systems
         WHERE player_id = ?
         UNION
         SELECT galaxy_id AS galaxyId
         FROM planets
         WHERE owner_player_id = ?
         ORDER BY galaxyId`,
        [req.user.sub, req.user.sub],
      );
      const [surveyedSystems] = await connection.execute(
        `SELECT galaxy_id AS galaxyId
         FROM player_surveyed_systems
         WHERE player_id = ?
         ORDER BY galaxyId`,
        [req.user.sub],
      );

      return {
        galaxyIds: systems.map((row) => Number(row.galaxyId)),
        surveyedGalaxyIds: surveyedSystems.map((row) => Number(row.galaxyId)),
        discoveredGalaxy,
        surveyedHomeSystem,
        newlyDiscoveredWorlds,
        scanRangeLy: scanRange,
        experienceAwarded,
      };
    });

    const io = req.app.get("io");
    io.to(req.user.sub).emit("exploration:update");
    if (result.experienceAwarded > 0) io.to(req.user.sub).emit("player:update");
    return res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to scan nearby systems:");
  }
});

router.post("/exploration/:galaxyId", async (req, res) => {
  const galaxyId = Number(req.params.galaxyId);
  if (!Number.isInteger(galaxyId) || galaxyId < 1 || galaxyId > GALAXY_COUNT) {
    return res.status(400).json({ error: "Invalid galaxy id" });
  }

  try {
    const systems = await executeQuery(
      `SELECT 1 FROM player_surveyed_systems
       WHERE player_id = ? AND galaxy_id = ?
       UNION
       SELECT 1 FROM planets
       WHERE owner_player_id = ? AND galaxy_id = ?
       LIMIT 1`,
      [req.user.sub, galaxyId, req.user.sub, galaxyId],
    );
    if (systems.length === 0) {
      return res.status(409).json({ error: "Use the Fleet scanner to discover this system first" });
    }
    return res.json({ galaxyId, alreadyExplored: true });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to save player exploration:");
  }
});

router.get("/research", async (req, res) => {
  try {
    const research = await executeQuery(
      `SELECT research_id AS researchId
       FROM player_research
       WHERE player_id = ?
       ORDER BY completed_at, research_id`,
      [req.user.sub],
    );
    return res.json({ researchIds: research.map(({ researchId }) => researchId) });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load player research:");
  }
});

router.get("/research/tree", async (req, res) => {
  try {
    const finished = await withTransaction((connection) => finishDueResearch(connection, req.user.sub));
    if (finished) {
      req.app.get("io").to(req.user.sub).emit("research:update");
      if (finished.experienceAwarded > 0) req.app.get("io").to(req.user.sub).emit("player:update");
    }
    const [skillRows, activeResearch, planets] = await Promise.all([
      executeQuery(
        `SELECT d.id, d.name, d.branch, rp.prerequisite_id AS prerequisiteId,
                pr.research_id IS NOT NULL AS completed
         FROM research_definitions d
         LEFT JOIN research_prerequisites rp ON rp.research_id = d.id
         LEFT JOIN player_research pr ON pr.player_id = ? AND pr.research_id = d.id
         ORDER BY d.branch, d.name, rp.prerequisite_id`,
        [req.user.sub],
      ),
      executeQuery(
        "SELECT research_id AS researchId, finishes_at AS finishesAt FROM player_research_queue WHERE player_id = ?",
        [req.user.sub],
      ),
      executeQuery(
        `SELECT p.name AS planetName, g.name AS galaxyName, p.resource, o.name AS oreName
         FROM planets p
         JOIN galaxies g ON g.id = p.galaxy_id
         LEFT JOIN ore_types o ON o.name = p.resource
         WHERE p.owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      ),
    ]);
    const planet = planets[0];
    if (!planet) return res.status(404).json({ error: "Home planet is not assigned" });
    if (!planet.oreName) throw new Error(`Unknown planet ore type: ${planet.resource}`);
    const skills = new Map();
    for (const row of skillRows) {
      if (!skills.has(row.id)) {
        const definition = RESEARCH_DISCIPLINES.get(row.id);
        if (!definition) throw new Error(`Unknown research definition in database: ${row.id}`);
        skills.set(row.id, {
          id: row.id,
          name: row.name,
          branch: row.branch,
          skillId: definition.skillId,
          skillName: definition.skillName,
          level: definition.level,
          available: definition.available,
          durationSeconds: definition.durationSeconds,
          credits: definition.credits,
          titanium: definition.titanium,
          completed: Boolean(Number(row.completed)),
          prerequisites: [],
        });
      }
      if (row.prerequisiteId) skills.get(row.id).prerequisites.push(row.prerequisiteId);
    }
    return res.json({
      homeworld: { planetName: planet.planetName, galaxyName: planet.galaxyName, ore: planet.oreName },
      activeResearch: activeResearch.length
        ? { researchId: activeResearch[0].researchId, finishesAt: new Date(activeResearch[0].finishesAt).toISOString() }
        : null,
      skills: [...skills.values()],
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load the research and ore tree:");
  }
});

router.post("/research/:researchId", async (req, res) => {
  const { researchId } = req.params;
  const definition = RESEARCH_DISCIPLINES.get(researchId);
  if (!definition) {
    return res.status(400).json({ error: "Unknown research discipline" });
  }
  if (!definition.available) {
    return res.status(409).json({ error: "This research level is not available yet" });
  }
  try {
    const result = await withTransaction(async (connection) => {
      const finished = await finishDueResearch(connection, req.user.sub);
      const [completedRows] = await connection.execute(
        "SELECT 1 FROM player_research WHERE player_id = ? AND research_id = ?",
        [req.user.sub, researchId],
      );
      if (completedRows.length) return { completed: true, started: false, finished };
      const [active] = await connection.execute(
        "SELECT research_id FROM player_research_queue WHERE player_id = ?",
        [req.user.sub],
      );
      if (active.length) throw Object.assign(new Error("Another research level is already in progress"), { status: 409 });
      const [prerequisiteRows] = await connection.execute(
        `SELECT rp.prerequisite_id
         FROM research_prerequisites rp
         LEFT JOIN player_research pr
           ON pr.player_id = ? AND pr.research_id = rp.prerequisite_id
         WHERE rp.research_id = ? AND pr.research_id IS NULL
         LIMIT 1`,
        [req.user.sub, researchId],
      );
      if (prerequisiteRows.length > 0) {
        throw Object.assign(new Error("Complete the required research first"), { status: 409 });
      }
      const [credits] = await connection.execute(
        "UPDATE players SET credits = credits - ? WHERE id = ? AND credits >= ?",
        [definition.credits, req.user.sub, definition.credits],
      );
      if (credits.affectedRows !== 1) throw Object.assign(new Error("Not enough credits for this research"), { status: 400 });
      const [titanium] = await connection.execute(
        `UPDATE player_resources SET amount = amount - ?
         WHERE player_id = ? AND resource = 'Titanium' AND amount >= ?`,
        [definition.titanium, req.user.sub, definition.titanium],
      );
      if (titanium.affectedRows !== 1) throw Object.assign(new Error("Not enough Titanium for this research"), { status: 400 });
      await connection.execute(
        `INSERT INTO player_research_queue (player_id, research_id, finishes_at)
         VALUES (?, ?, TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(3)))`,
        [req.user.sub, researchId, definition.durationSeconds],
      );
      return { completed: false, started: true, finished };
    });
    const io = req.app.get("io");
    if (result.started || result.finished) io.to(req.user.sub).emit("player:update");
    if (result.finished) io.to(req.user.sub).emit("research:update");
    return res.json({ researchId, completed: result.completed, started: result.started });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to complete research:");
  }
});

router.get("/fleet", async (req, res) => {
  try {
    const ships = await executeQuery(
      `SELECT s.id, s.name, COALESCE(s.location_name, 'Unknown') AS location,
              s.hp, s.hp_max AS hpMax, s.shield, s.status,
              s.speed_rating AS speedRating, s.attack, s.defense,
              s.cargo_capacity AS cargoCapacity, s.crew_count AS crewCount,
              s.fuel, s.fuel_capacity AS fuelCapacity,
              s.design_id AS designId,
              s.location_planet_id AS locationPlanetId,
              p.galaxy_id AS locationGalaxyId,
              p.planet_number AS locationPlanetNumber,
              m.id AS movementId, m.destination_name AS movementDestinationName,
              destination.galaxy_id AS destinationGalaxyId,
              destination.planet_number AS destinationPlanetNumber,
              TIMESTAMPDIFF(MICROSECOND, m.started_game_at, clock.game_time_at) / 1000000.0 AS movementElapsedSeconds,
              TIMESTAMPDIFF(MICROSECOND, m.started_game_at, m.estimated_arrival) / 1000000.0 AS movementDurationSeconds,
              m.fuel_total AS movementFuelTotal, m.fuel_consumed AS movementFuelConsumed,
              COALESCE(s.design_name, sd.design_name) AS designName,
              COALESCE(s.design_length_m, sd.length_m) AS lengthM,
              COALESCE(s.design_beam_m, sd.beam_m) AS beamM,
              sc.class_name AS className,
              s.mining_tool AS miningTool
       FROM ships s
       LEFT JOIN ship_classes sc ON sc.id = s.class_id
       LEFT JOIN ship_designs sd ON sd.id = s.design_id
       LEFT JOIN planets p ON p.id = s.location_planet_id
       LEFT JOIN fleet_movements m ON m.id = (
         SELECT MAX(active.id) FROM fleet_movements active
         WHERE active.ship_id = s.id AND active.player_id = s.player_id AND active.status = 'moving'
       )
       LEFT JOIN planets destination ON destination.id = m.destination_planet_id
       LEFT JOIN game_clock clock ON clock.id = 1
       WHERE s.player_id = ?
       ORDER BY s.built_at DESC`,
      [req.user.sub],
    );
    return res.json(ships.map((ship) => {
      const { movementId, movementDestinationName, destinationGalaxyId, destinationPlanetNumber, movementElapsedSeconds, movementDurationSeconds,
        movementFuelTotal, movementFuelConsumed, ...details } = ship;
      const duration = Number(movementDurationSeconds);
      const elapsed = Number(movementElapsedSeconds);
      return {
        ...details,
        movement: ship.status === "moving" && destinationGalaxyId != null
          && ship.locationGalaxyId != null && movementElapsedSeconds != null
          && movementDurationSeconds != null && Number.isFinite(duration) && duration > 0 && Number.isFinite(elapsed)
          ? {
              id: Number(movementId),
              destinationName: movementDestinationName || `Planet ${destinationPlanetNumber}`,
              destinationGalaxyId: Number(destinationGalaxyId),
              destinationPlanetNumber: Number(destinationPlanetNumber),
              elapsedGameSeconds: Math.max(0, Math.min(elapsed, duration)),
              durationGameSeconds: duration,
              timeMultiplier: getGameTimeMultiplier(),
              fuelTotal: Number(movementFuelTotal),
              fuelConsumed: Number(movementFuelConsumed),
            }
          : null,
      };
    }));
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load player fleet:");
  }
});

router.get("/mining", async (req, res) => {
  try {
    const homeworld = await ensurePlayerHomeworld(req.user.sub);
    if (!homeworld) return res.status(404).json({ error: "Player not found" });

    let [mining] = await executeQuery(
      `SELECT p.name AS planetName, p.resource, p.ore_reserve AS oreReserve,
              p.orbit_x, p.orbit_y,
              pm.workers_available AS workersAvailable,
              pm.workers_assigned AS workersAssigned,
              pm.ore_mined AS oreMined,
              GREATEST(TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, gc.game_time_at), 0)
                AS cycleElapsedMicroseconds,
              EXISTS (
                SELECT 1 FROM ships s
                WHERE s.player_id = pm.player_id
                  AND s.location_planet_id = p.id
                  AND s.status IN ('docked', 'idle')
                  AND s.mining_tool = 'laser_cutter'
              ) AS cutterAvailable,
              EXISTS (
                SELECT 1 FROM player_mining_targets t
                JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = p.id
                JOIN ships s ON s.id = t.ship_id AND s.player_id = pm.player_id
                WHERE t.player_id = pm.player_id AND r.ore_remaining > 0
                  AND s.location_planet_id = p.id AND s.status IN ('docked', 'idle')
                  AND s.mining_tool = 'laser_cutter'
              ) AS isMining
       FROM planets p
       JOIN planet_mining pm ON pm.planet_id = p.id
       JOIN game_clock gc ON gc.id = 1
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
        `SELECT p.name AS planetName, p.resource, p.ore_reserve AS oreReserve,
                p.orbit_x, p.orbit_y,
                pm.workers_available AS workersAvailable,
                pm.workers_assigned AS workersAssigned,
                pm.ore_mined AS oreMined,
                GREATEST(TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, gc.game_time_at), 0)
                  AS cycleElapsedMicroseconds,
                EXISTS (
                  SELECT 1 FROM ships s
                  WHERE s.player_id = pm.player_id
                    AND s.location_planet_id = p.id
                    AND s.status IN ('docked', 'idle')
                    AND s.mining_tool = 'laser_cutter'
                ) AS cutterAvailable,
                EXISTS (
                  SELECT 1 FROM player_mining_targets t
                  JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = p.id
                  JOIN ships s ON s.id = t.ship_id AND s.player_id = pm.player_id
                  WHERE t.player_id = pm.player_id AND r.ore_remaining > 0
                    AND s.location_planet_id = p.id AND s.status IN ('docked', 'idle')
                    AND s.mining_tool = 'laser_cutter'
                ) AS isMining
         FROM planets p
         JOIN planet_mining pm ON pm.planet_id = p.id
         JOIN game_clock gc ON gc.id = 1
         WHERE p.owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      );
    }

    const resourceSummary = await executeQuery(
      `SELECT p.resource,
              SUM(pm.ore_mined) AS totalMined,
              SUM(
                CASE
                  WHEN p.ore_reserve > 0
                    AND EXISTS (
                      SELECT 1
                      FROM player_mining_targets t
                      JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = p.id
                      JOIN ships s ON s.id = t.ship_id AND s.player_id = pm.player_id
                      WHERE t.player_id = pm.player_id AND r.ore_remaining > 0
                        AND s.location_planet_id = p.id
                        AND s.status IN ('docked', 'idle')
                        AND s.mining_tool = 'laser_cutter'
                    )
                  THEN 1
                  ELSE 0
                END
              ) AS orePerCycle
       FROM planet_mining pm
       JOIN planets p ON p.id = pm.planet_id
       WHERE pm.player_id = ?
       GROUP BY p.resource
       ORDER BY p.resource`,
      [req.user.sub],
    );

    const cycleSeconds = await targetCycleSeconds(req.user.sub);
    return res.json({
      planetName: mining.planetName,
      resource: mining.resource,
      workersAvailable: Number(mining.workersAvailable),
      workersAssigned: Number(mining.workersAssigned),
      oreMined: Number(mining.oreMined),
      cutterAvailable: Boolean(Number(mining.cutterAvailable)),
      orePerCycle: Number(mining.isMining) && Number(mining.oreReserve) > 0 ? 1 : 0,
      cycleSeconds,
      cycleElapsedSeconds: Number(mining.isMining) && Number(mining.oreReserve) > 0
        ? (Number(mining.cycleElapsedMicroseconds ?? 0) % (cycleSeconds * 1_000_000)) / 1_000_000
        : 0,
      timeMultiplier: getGameTimeMultiplier(),
      resourceSummary: resourceSummary.map((entry) => ({
        resource: entry.resource,
        totalMined: Number(entry.totalMined),
        orePerCycle: Number(entry.orePerCycle),
      })),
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
    parsedGalaxyId > GALAXY_COUNT ||
    !Number.isInteger(parsedPlanetNumber) ||
    parsedPlanetNumber < 1 ||
    parsedPlanetNumber > 10
  ) {
    return null;
  }
  return { galaxyId: parsedGalaxyId, planetNumber: parsedPlanetNumber };
}

const PLANET_BUILDING_TYPES = new Set([
  "dark_matter_mine",
  "sand_mine",
  "research_lab",
  "fuel_factory",
  "ship_parts",
  "liquid_extractor",
  "colony_center",
]);

function getPlanetBuildingCapacity(galaxyId, planetNumber) {
  const planetSeed = (Math.imul(galaxyId, 31) + (planetNumber - 1) * 17) >>> 0;
  const slotSeed = Math.imul(planetSeed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
  return 1 + (slotSeed % 25);
}

async function readPlanetConstructionStatus(playerId, galaxyId, planetNumber, isAdmin = false) {
  const planets = await executeQuery(
    `SELECT id, owner_player_id
     FROM planets
     WHERE galaxy_id = ? AND planet_number = ?
     LIMIT 1`,
    [galaxyId, planetNumber],
  );
  const planet = planets[0];
  if (!planet) return null;

  const owned = planet.owner_player_id === playerId;
  const buildings = owned || isAdmin
    ? await executeQuery(
      `SELECT slot_index AS slotIndex, building_type AS buildingType, level
       FROM planet_buildings
       WHERE planet_id = ?${isAdmin ? "" : " AND player_id = ?"}
       ORDER BY slot_index`,
      isAdmin ? [planet.id] : [planet.id, playerId],
    )
    : [];
  return {
    owned,
    capacity: getPlanetBuildingCapacity(galaxyId, planetNumber),
    buildings: buildings.map((building) => ({
      slotIndex: Number(building.slotIndex),
      buildingType: building.buildingType,
      level: Number(building.level),
    })),
  };
}

router.get("/planet/:galaxyId/:planetNumber/buildings", async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  try {
    const construction = await readPlanetConstructionStatus(
      req.user.sub,
      coordinates.galaxyId,
      coordinates.planetNumber,
      isAdminUser(req.user),
    );
    if (!construction) return res.status(404).json({ error: "Planet not found" });
    return res.json(construction);
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load planet construction status:");
  }
});

router.put("/planet/:galaxyId/:planetNumber/buildings", async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  const { buildingType, slotIndex } = req.body ?? {};
  if (!PLANET_BUILDING_TYPES.has(buildingType)) {
    return res.status(400).json({ error: "buildingType is not a supported structure" });
  }
  const capacity = getPlanetBuildingCapacity(
    coordinates.galaxyId,
    coordinates.planetNumber,
  );
  if (!Number.isSafeInteger(slotIndex) || slotIndex < 0 || slotIndex >= capacity) {
    return res.status(400).json({ error: "slotIndex is outside this planet's build capacity" });
  }

  try {
    const experienceAwarded = await withTransaction(async (connection) => {
      const [planetRows] = await connection.execute(
        `SELECT id, owner_player_id
         FROM planets
         WHERE galaxy_id = ? AND planet_number = ?
         LIMIT 1
         FOR UPDATE`,
        [coordinates.galaxyId, coordinates.planetNumber],
      );
      const planet = planetRows[0];
      if (!planet) throw Object.assign(new Error("Planet not found"), { status: 404 });
      if (planet.owner_player_id !== req.user.sub) {
        throw Object.assign(new Error("Only owned planets can be developed"), { status: 403 });
      }

      const [slotRows] = await connection.execute(
        `SELECT building_type AS buildingType, level
         FROM planet_buildings
         WHERE planet_id = ? AND player_id = ? AND slot_index = ?
         FOR UPDATE`,
        [planet.id, req.user.sub, slotIndex],
      );
      const existing = slotRows[0];
      if (existing) {
        if (
          buildingType === "colony_center" &&
          existing.buildingType === "colony_center" &&
          Number(existing.level) === 1
        ) {
          await connection.execute(
            `UPDATE planet_buildings
             SET level = 2
             WHERE planet_id = ? AND player_id = ? AND slot_index = ?`,
            [planet.id, req.user.sub, slotIndex],
          );
          return awardExperience(connection, req.user.sub, "constructionUpgrade");
        }
        throw Object.assign(new Error("That construction slot is already occupied"), { status: 409 });
      }

      if (buildingType === "colony_center") {
        const [centers] = await connection.execute(
          `SELECT slot_index
           FROM planet_buildings
           WHERE planet_id = ? AND player_id = ? AND building_type = 'colony_center'
           LIMIT 1`,
          [planet.id, req.user.sub],
        );
        if (centers.length > 0) {
          throw Object.assign(new Error("This planet already has a Colony Center"), { status: 409 });
        }
      }
      if (buildingType === "liquid_extractor") {
        const [centers] = await connection.execute(
          `SELECT slot_index
           FROM planet_buildings
           WHERE planet_id = ? AND player_id = ?
             AND building_type = 'colony_center' AND level >= 2
           LIMIT 1`,
          [planet.id, req.user.sub],
        );
        if (centers.length === 0) {
          throw Object.assign(
            new Error("Upgrade a Colony Center to level 2 before building a Liquid Extractor"),
            { status: 409 },
          );
        }
      }

      await connection.execute(
        `INSERT INTO planet_buildings
          (planet_id, player_id, slot_index, building_type, level)
         VALUES (?, ?, ?, ?, 1)`,
        [planet.id, req.user.sub, slotIndex, buildingType],
      );
      return awardExperience(connection, req.user.sub, "construction");
    });

    const construction = await readPlanetConstructionStatus(
      req.user.sub,
      coordinates.galaxyId,
      coordinates.planetNumber,
      isAdminUser(req.user),
    );
    if (!construction) return res.status(404).json({ error: "Planet not found" });
    if (experienceAwarded > 0) req.app.get("io").to(req.user.sub).emit("player:update");
    return res.json({ ...construction, experienceAwarded });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to update planet construction:");
  }
});

router.put("/admin/planet/:galaxyId/:planetNumber/ore-reserve", requireAdmin, async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  const { oreReserve } = req.body ?? {};
  if (!Number.isSafeInteger(oreReserve) || oreReserve < 0 || oreReserve > 1_000_000_000) {
    return res.status(400).json({ error: "oreReserve must be a whole number from 0 to 1,000,000,000" });
  }

  try {
    await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT id FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const [planets] = await connection.execute(
        `SELECT id, resource
         FROM planets
         WHERE galaxy_id = ? AND planet_number = ?
         LIMIT 1
         FOR UPDATE`,
        [coordinates.galaxyId, coordinates.planetNumber],
      );
      if (!planets[0]) throw Object.assign(new Error("Planet not found"), { status: 404 });
      await connection.execute(
        "UPDATE planets SET ore_reserve = ? WHERE id = ?",
        [oreReserve, planets[0].id],
      );
      await connection.execute("DELETE FROM planet_rocks WHERE planet_id = ?", [planets[0].id]);
      const [scans] = await connection.execute(
        "SELECT 1 FROM planet_rock_scans WHERE planet_id = ? LIMIT 1",
        [planets[0].id],
      );
      if (scans.length) {
        await initializePlanetRocks(connection, { ...planets[0], ore_reserve: oreReserve });
      }
    });
    return res.json({ success: true, oreReserve });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Admin failed to update planet ore reserve:");
  }
});

router.put("/admin/planet/:galaxyId/:planetNumber/buildings", requireAdmin, async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  const { buildingType, slotIndex, level } = req.body ?? {};
  if (!PLANET_BUILDING_TYPES.has(buildingType)) {
    return res.status(400).json({ error: "buildingType is not a supported structure" });
  }
  const capacity = getPlanetBuildingCapacity(coordinates.galaxyId, coordinates.planetNumber);
  if (!Number.isSafeInteger(slotIndex) || slotIndex < 0 || slotIndex >= capacity) {
    return res.status(400).json({ error: "slotIndex is outside this planet's build capacity" });
  }
  if (!Number.isSafeInteger(level) || level < 1 || level > 255) {
    return res.status(400).json({ error: "level must be a whole number from 1 to 255" });
  }

  try {
    await withTransaction(async (connection) => {
      const [planetRows] = await connection.execute(
        `SELECT id, owner_player_id
         FROM planets
         WHERE galaxy_id = ? AND planet_number = ?
         LIMIT 1
         FOR UPDATE`,
        [coordinates.galaxyId, coordinates.planetNumber],
      );
      const planet = planetRows[0];
      if (!planet) throw Object.assign(new Error("Planet not found"), { status: 404 });
      if (planet.owner_player_id && planet.owner_player_id !== req.user.sub) {
        throw Object.assign(new Error("Admin building tests cannot alter another player's planet"), { status: 403 });
      }

      await connection.execute(
        `INSERT INTO planet_buildings
          (planet_id, player_id, slot_index, building_type, level)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           player_id = VALUES(player_id),
           building_type = VALUES(building_type),
           level = VALUES(level)`,
        [planet.id, planet.owner_player_id ?? req.user.sub, slotIndex, buildingType, level],
      );
    });

    const construction = await readPlanetConstructionStatus(
      req.user.sub,
      coordinates.galaxyId,
      coordinates.planetNumber,
      true,
    );
    if (!construction) return res.status(404).json({ error: "Planet not found" });
    return res.json(construction);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Admin failed to update planet building test:");
  }
});

router.delete("/admin/planet/:galaxyId/:planetNumber/buildings/:slotIndex", requireAdmin, async (req, res) => {
  const coordinates = parsePlanetCoordinates(req.params.galaxyId, req.params.planetNumber);
  if (!coordinates) return res.status(400).json({ error: "Invalid planet coordinates" });
  const slotIndex = Number(req.params.slotIndex);
  const capacity = getPlanetBuildingCapacity(coordinates.galaxyId, coordinates.planetNumber);
  if (!Number.isSafeInteger(slotIndex) || slotIndex < 0 || slotIndex >= capacity) {
    return res.status(400).json({ error: "slotIndex is outside this planet's build capacity" });
  }

  try {
    await withTransaction(async (connection) => {
      const [planetRows] = await connection.execute(
        `SELECT id, owner_player_id
         FROM planets
         WHERE galaxy_id = ? AND planet_number = ?
         LIMIT 1
         FOR UPDATE`,
        [coordinates.galaxyId, coordinates.planetNumber],
      );
      const planet = planetRows[0];
      if (!planet) throw Object.assign(new Error("Planet not found"), { status: 404 });
      if (planet.owner_player_id && planet.owner_player_id !== req.user.sub) {
        throw Object.assign(new Error("Admin building tests cannot alter another player's planet"), { status: 403 });
      }
      await connection.execute(
        "DELETE FROM planet_buildings WHERE planet_id = ? AND slot_index = ?",
        [planet.id, slotIndex],
      );
    });

    const construction = await readPlanetConstructionStatus(
      req.user.sub,
      coordinates.galaxyId,
      coordinates.planetNumber,
      true,
    );
    if (!construction) return res.status(404).json({ error: "Planet not found" });
    return res.json(construction);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Admin failed to remove planet test building:");
  }
});

async function readPlanetMiningStatus(playerId, galaxyId, planetNumber) {
  const rows = await executeQuery(
    `SELECT p.id AS planetId, p.name AS planetName, p.resource,
            p.ore_reserve AS oreReserve,
            COALESCE(pm.workers_available, 25) AS workersAvailable,
            COALESCE(pm.workers_assigned, 0) AS workersAssigned,
            COALESCE(pm.ore_mined, 0) AS oreMined,
            GREATEST(TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, gc.game_time_at), 0)
              AS cycleElapsedMicroseconds,
            EXISTS (
              SELECT 1 FROM ships s
              WHERE s.player_id = ?
                AND s.location_planet_id = p.id
                AND s.status IN ('docked', 'idle')
                AND s.mining_tool = 'laser_cutter'
            ) AS cutterAvailable,
            EXISTS (
              SELECT 1 FROM player_mining_targets t
              JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = p.id
              JOIN ships s ON s.id = t.ship_id AND s.player_id = t.player_id
              WHERE t.player_id = ? AND r.ore_remaining > 0
                AND s.location_planet_id = p.id AND s.status IN ('docked', 'idle')
                AND s.mining_tool = 'laser_cutter'
            ) AS isMining
     FROM planets p
     LEFT JOIN planet_mining pm
       ON pm.planet_id = p.id AND pm.player_id = ?
     LEFT JOIN game_clock gc ON gc.id = 1
     WHERE p.galaxy_id = ? AND p.planet_number = ?
     LIMIT 1`,
    [playerId, playerId, playerId, galaxyId, planetNumber],
  );
  return rows[0] ?? null;
}

async function targetCycleSeconds(playerId) {
  const rows = await executeQuery(
    `SELECT d.weapon_level AS weaponLevel
     FROM player_mining_targets t
     JOIN ships s ON s.id = t.ship_id
     LEFT JOIN ship_designs d ON d.id = s.design_id
     WHERE t.player_id = ?
     LIMIT 1`,
    [playerId],
  );
  return miningCycleSeconds({ weaponLevel: rows[0]?.weaponLevel ?? 1, resource: rows[0]?.resource });
}

router.get("/mining/location/:shipId", async (req, res) => {
  try {
    const ships = await executeQuery(
      `SELECT s.status, s.mining_tool AS miningTool, s.location_name AS locationName,
              s.location_planet_id AS planetId, p.name AS planetName,
              g.name AS galaxyName, d.weapon_level AS weaponLevel
       FROM ships s
       LEFT JOIN planets p ON p.id = s.location_planet_id
       LEFT JOIN galaxies g ON g.id = p.galaxy_id
       LEFT JOIN ship_designs d ON d.id = s.design_id
       WHERE s.id = ? AND s.player_id = ?
       LIMIT 1`,
      [req.params.shipId, req.user.sub],
    );
    const ship = ships[0];
    if (!ship) return res.status(404).json({ error: "Ship not found" });
    if (!["docked", "idle"].includes(ship.status)) {
      return res.json({ location: null, players: [], scanned: false, rocks: [], miningCycle: null });
    }
    if (!ship.planetId) {
      return res.json({
        location: { name: ship.locationName, kind: "untracked" },
        players: [],
        scanned: false,
        rocks: [],
        miningCycle: null,
      });
    }
    const players = await executeQuery(
      `SELECT DISTINCT p.username, s.player_id = ? AS isSelf
       FROM ships s
       JOIN players p ON p.id = s.player_id
       WHERE s.location_planet_id = ? AND s.player_id = ?
         AND s.status IN ('docked', 'idle')
       ORDER BY p.username`,
      [req.user.sub, ship.planetId, req.user.sub],
    );
    const scans = await executeQuery(
      "SELECT 1 FROM planet_rock_scans WHERE planet_id = ? AND player_id = ? LIMIT 1",
      [ship.planetId, req.user.sub],
    );
    const rocks = scans.length ? await executeQuery(
      `SELECT r.id, r.slot_index AS slotIndex, r.resource, r.distance_ly AS distanceLy, r.ore_remaining AS oreRemaining,
              t.rock_id IS NOT NULL AS selected,
              GREATEST(TIMESTAMPDIFF(MICROSECOND, pm.last_cycle_at, gc.game_time_at), 0)
                AS cycleElapsedMicroseconds
       FROM planet_rocks r
       LEFT JOIN player_mining_targets t
         ON t.player_id = ? AND t.ship_id = ? AND t.rock_id = r.id
       LEFT JOIN planet_mining pm ON pm.planet_id = r.planet_id AND pm.player_id = t.player_id
       LEFT JOIN game_clock gc ON gc.id = 1
       WHERE r.planet_id = ? AND r.ore_remaining > 0
       ORDER BY r.distance_ly, r.id`,
      [req.user.sub, req.params.shipId, ship.planetId],
    ) : [];
    const activeRock = ship.miningTool === "laser_cutter"
      ? rocks.find((rock) => Number(rock.selected) && rock.cycleElapsedMicroseconds !== null)
      : null;
    const cycleSeconds = miningCycleSeconds({ weaponLevel: ship.weaponLevel ?? 1, resource: activeRock?.resource });
    return res.json({
      location: { name: ship.planetName, galaxyName: ship.galaxyName, kind: "planet" },
      players: players.map((player) => ({
        username: player.username,
        isSelf: Boolean(Number(player.isSelf)),
      })),
      scanned: scans.length > 0,
      timeMultiplier: getGameTimeMultiplier(),
      miningCycle: activeRock ? {
        rockId: Number(activeRock.id),
        elapsedGameSeconds: Math.min(cycleSeconds, Number(activeRock.cycleElapsedMicroseconds) / 1_000_000),
        cycleSeconds,
        laserLevel: Math.max(1, Number(ship.weaponLevel) || 1),
        timeMultiplier: getGameTimeMultiplier(),
      } : null,
      rocks: rocks.map((rock) => ({
        id: Number(rock.id),
        fieldId: Number(rock.slotIndex) % 3 + 1,
        fieldSlot: Math.floor(Number(rock.slotIndex) / 3),
        resource: rock.resource,
        distanceKm: Math.round(Number(rock.distanceLy) * ROCK_KM_PER_UNIT),
        oreRemaining: Number(rock.oreRemaining),
        selected: Boolean(Number(rock.selected)),
        canMine: canMineOre(rock.resource),
      })),
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load local mining contacts:");
  }
});

async function lockMiningShip(connection, playerId, shipId) {
  const [ships] = await connection.execute(
    `SELECT s.id, s.status, s.mining_tool, p.id AS planet_id, p.resource, p.ore_reserve
     FROM ships s
     LEFT JOIN planets p ON p.id = s.location_planet_id
     WHERE s.id = ? AND s.player_id = ?
     LIMIT 1 FOR UPDATE`,
    [shipId, playerId],
  );
  const ship = ships[0];
  if (!ship) throw Object.assign(new Error("Ship not found"), { status: 404 });
  if (!["docked", "idle"].includes(ship.status) || !ship.planet_id) {
    throw Object.assign(new Error("The ship must be at a tracked planet"), { status: 409 });
  }
  return ship;
}

router.post("/mining/location/:shipId/scan", async (req, res) => {
  try {
    await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const ship = await lockMiningShip(connection, req.user.sub, req.params.shipId);
      const [planets] = await connection.execute(
        "SELECT id, resource, ore_reserve FROM planets WHERE id = ? FOR UPDATE",
        [ship.planet_id],
      );
      if (!planets.length) throw new Error("Ship planet is unavailable");
      await initializePlanetRocks(connection, planets[0]);
      await connection.execute(
        `INSERT IGNORE INTO planet_rock_scans (planet_id, player_id, scanned_at)
         VALUES (?, ?, ?)`,
        [ship.planet_id, req.user.sub, clock[0].game_time_at],
      );
    });
    return res.json({ success: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to scan planet rocks:");
  }
});

router.put("/mining/location/:shipId/target", async (req, res) => {
  const { rockId } = req.body ?? {};
  if (!Number.isSafeInteger(rockId) || rockId < 1 || rockId > 2_147_483_647) {
    return res.status(400).json({ error: "Choose a valid rock" });
  }
  try {
    await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const ship = await lockMiningShip(connection, req.user.sub, req.params.shipId);
      if (ship.mining_tool !== "laser_cutter") {
        throw Object.assign(new Error("Equip a laser cutter on this ship first"), { status: 409 });
      }
      const [rocks] = await connection.execute(
        `SELECT r.id, r.resource, r.ore_remaining, r.distance_ly
         FROM planet_rocks r
         JOIN planet_rock_scans scan ON scan.planet_id = r.planet_id AND scan.player_id = ?
         WHERE r.id = ? AND r.planet_id = ?
         LIMIT 1 FOR UPDATE`,
        [req.user.sub, rockId, ship.planet_id],
      );
      const rock = rocks[0];
      if (!rock) throw Object.assign(new Error("Scan this planet and choose one of its rocks"), { status: 404 });
      if (!canMineOre(rock.resource)) {
        throw Object.assign(new Error("This ore requires a mining skill that is not available yet"), { status: 403 });
      }
      if (Number(rock.ore_remaining) <= 0 || Number(ship.ore_reserve) <= 0 || Number(rock.distance_ly) > 90) {
        throw Object.assign(new Error("This rock is depleted or out of mining range"), { status: 409 });
      }
      const [rockTargets] = await connection.execute(
        "SELECT player_id FROM player_mining_targets WHERE rock_id = ? FOR UPDATE",
        [rock.id],
      );
      if (rockTargets.length && rockTargets[0].player_id !== req.user.sub) {
        throw Object.assign(new Error("This rock is currently unavailable"), { status: 409 });
      }
      const [playerTargets] = await connection.execute(
        "SELECT player_id FROM player_mining_targets WHERE player_id = ? FOR UPDATE",
        [req.user.sub],
      );
      await connection.execute(
        `INSERT INTO planet_mining (planet_id, player_id, last_cycle_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE last_cycle_at = VALUES(last_cycle_at)`,
        [ship.planet_id, req.user.sub, clock[0].game_time_at],
      );
      if (playerTargets.length) {
        await connection.execute(
          "UPDATE player_mining_targets SET ship_id = ?, rock_id = ? WHERE player_id = ?",
          [ship.id, rock.id, req.user.sub],
        );
      } else {
        await connection.execute(
          "INSERT INTO player_mining_targets (player_id, ship_id, rock_id) VALUES (?, ?, ?)",
          [req.user.sub, ship.id, rock.id],
        );
      }
    });
    const io = req.app.get("io");
    if (io) io.to(req.user.sub).emit("fleet:update", { resources: ["mining"] });
    return res.json({ success: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "This rock is currently unavailable" });
    }
    return handleDatabaseError(res, error, "Failed to select a mining rock:");
  }
});

router.delete("/mining/location/:shipId/target", async (req, res) => {
  try {
    await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT id FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const [ships] = await connection.execute(
        "SELECT id FROM ships WHERE id = ? AND player_id = ? LIMIT 1 FOR UPDATE",
        [req.params.shipId, req.user.sub],
      );
      if (!ships.length) throw Object.assign(new Error("Ship not found"), { status: 404 });
      await connection.execute(
        "DELETE FROM player_mining_targets WHERE player_id = ? AND ship_id = ?",
        [req.user.sub, req.params.shipId],
      );
    });
    const io = req.app.get("io");
    if (io) io.to(req.user.sub).emit("fleet:update", { resources: ["mining"] });
    return res.json({ success: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to stop mining:");
  }
});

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
    const cycleSeconds = await targetCycleSeconds(req.user.sub);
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
      orePerCycle: Number(mining.isMining) && Number(mining.oreReserve) > 0 ? 1 : 0,
      cycleSeconds,
      cycleElapsedSeconds: Number(mining.isMining) && Number(mining.oreReserve) > 0
        ? (Number(mining.cycleElapsedMicroseconds ?? 0) % (cycleSeconds * 1_000_000)) / 1_000_000
        : 0,
      timeMultiplier: getGameTimeMultiplier(),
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
         WHERE player_id = ? AND location_planet_id = ?
           AND status IN ('docked', 'idle')
           AND mining_tool = 'laser_cutter'
         LIMIT 1`,
        [req.user.sub, planet.id],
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
         WHERE player_id = ? AND location_planet_id = ?
           AND status IN ('docked', 'idle')
           AND mining_tool = 'laser_cutter'
         LIMIT 1`,
        [req.user.sub, homeworld.id],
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

router.get("/wallet", async (req, res) => {
  try {
    const isAdmin = isAdminUser(req.user);
    const knownFuelHubFilter = isAdmin
      ? ""
      : `AND (
          p.owner_player_id = ?
          OR EXISTS (
            SELECT 1 FROM player_explored_systems e
            WHERE e.player_id = ? AND e.galaxy_id = p.galaxy_id
          )
        )`;
    const knownFuelHubValues = isAdmin ? [] : [req.user.sub, req.user.sub];
    const [players, resources, transactions, fuelHubs, market] = await Promise.all([
      executeQuery("SELECT credits FROM players WHERE id = ? LIMIT 1", [req.user.sub]),
      executeQuery(
        `SELECT resource, amount
         FROM player_resources
         WHERE player_id = ? AND amount > 0
         ORDER BY resource`,
        [req.user.sub],
      ),
      executeQuery(
        `SELECT id, transaction_type AS type, resource, quantity,
                unit_price AS unitPrice, total_credits AS totalCredits,
                details, created_at AS createdAt
         FROM wallet_transactions
         WHERE player_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
        [req.user.sub],
      ),
      executeQuery(
        `SELECT p.id AS planetId, p.name AS planetName,
                g.name AS galaxyName, SUM(b.fuel_stock) AS fuelStock
         FROM planet_buildings b
         JOIN planets p ON p.id = b.planet_id
         JOIN galaxies g ON g.id = p.galaxy_id
         WHERE b.building_type = 'fuel_factory' AND b.fuel_stock > 0
         ${knownFuelHubFilter}
         GROUP BY p.id, p.name, g.name
         ORDER BY g.name, p.name`,
        knownFuelHubValues,
      ),
      executeQuery(
        `SELECT resource, price, change_amount AS \`change\`, supply
         FROM market_prices
         WHERE resource IN (${Array.from(TRADEABLE_RESOURCES, () => "?").join(", ")})
         ORDER BY resource`,
        [...TRADEABLE_RESOURCES],
      ),
    ]);
    if (!players[0]) return res.status(404).json({ error: "Player not found" });
    return res.json({
      credits: Number(players[0].credits),
      resources: resources.map(({ resource, amount }) => ({ resource, amount: Number(amount) })),
      transactions: transactions.map((entry) => ({
        ...entry,
        id: Number(entry.id),
        quantity: Number(entry.quantity),
        unitPrice: Number(entry.unitPrice),
        totalCredits: Number(entry.totalCredits),
        createdAt: new Date(entry.createdAt).toISOString(),
      })),
      fuelHubs: fuelHubs.map((hub) => ({
        ...hub,
        planetId: Number(hub.planetId),
        fuelStock: Number(hub.fuelStock),
      })),
      market: market.map((entry) => ({
        resource: entry.resource,
        price: Number(entry.price),
        change: Number(entry.change),
        supply: entry.supply,
      })),
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load player wallet:");
  }
});

router.post("/wallet/trade", async (req, res) => {
  const { type, resource, quantity } = req.body ?? {};
  if (!["buy", "sell"].includes(type) || !TRADEABLE_RESOURCES.has(resource)) {
    return res.status(400).json({ error: "Choose a supported resource and buy or sell action" });
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) {
    return res.status(400).json({ error: "Quantity must be a whole number from 1 to 1,000,000" });
  }

  try {
    const result = await withTransaction(async (connection) => {
      const [priceRows] = await connection.execute(
        "SELECT price FROM market_prices WHERE resource = ? LIMIT 1 FOR UPDATE",
        [resource],
      );
      if (!priceRows[0]) {
        throw Object.assign(new Error("Resource is not currently listed on the market"), { status: 404 });
      }
      const unitPrice = Number(priceRows[0].price);
      const totalCredits = Math.round(unitPrice * quantity);
      if (!Number.isSafeInteger(totalCredits) || totalCredits < 1) {
        throw Object.assign(new Error("Trade total is outside the supported credit range"), { status: 400 });
      }

      if (type === "buy") {
        const [debit] = await connection.execute(
          `UPDATE players SET credits = credits - ?
           WHERE id = ? AND credits >= ?`,
          [totalCredits, req.user.sub, totalCredits],
        );
        if (debit.affectedRows !== 1) {
          throw Object.assign(new Error("Insufficient credits for this purchase"), { status: 400 });
        }
        await connection.execute(
          `INSERT INTO player_resources (player_id, resource, amount)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE amount = amount + VALUES(amount)`,
          [req.user.sub, resource, quantity],
        );
      } else {
        const [debit] = await connection.execute(
          `UPDATE player_resources
           SET amount = amount - ?
           WHERE player_id = ? AND resource = ? AND amount >= ?`,
          [quantity, req.user.sub, resource, quantity],
        );
        if (debit.affectedRows !== 1) {
          throw Object.assign(new Error(`Not enough ${resource} in your wallet inventory`), { status: 400 });
        }
        await connection.execute(
          "UPDATE players SET credits = credits + ? WHERE id = ?",
          [totalCredits, req.user.sub],
        );
      }

      await connection.execute(
        `INSERT INTO wallet_transactions
          (player_id, transaction_type, resource, quantity, unit_price, total_credits, details)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.sub,
          type,
          resource,
          quantity,
          unitPrice,
          totalCredits,
          `${type === "buy" ? "Market purchase" : "Market sale"} · ${resource}`,
        ],
      );
      const [players] = await connection.execute(
        "SELECT credits FROM players WHERE id = ? LIMIT 1",
        [req.user.sub],
      );
      return { credits: Number(players[0].credits) };
    });
    const io = req.app.get("io");
    if (io) io.to(req.user.sub).emit("player:update");
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to process market trade:");
  }
});

router.post("/wallet/refuel", async (req, res) => {
  const shipId = typeof req.body?.shipId === "string" ? req.body.shipId : "";
  const hubPlanetId = Number(req.body?.hubPlanetId);
  if (!shipId || !Number.isSafeInteger(hubPlanetId) || hubPlanetId < 1) {
    return res.status(400).json({ error: "A ship and fuel hub are required" });
  }

  try {
    const result = await withTransaction(async (connection) => {
      const [ships] = await connection.execute(
        `SELECT id, name, status, location_planet_id AS locationPlanetId,
                fuel, fuel_capacity AS fuelCapacity
         FROM ships
         WHERE id = ? AND player_id = ?
         LIMIT 1
         FOR UPDATE`,
        [shipId, req.user.sub],
      );
      const ship = ships[0];
      if (!ship) throw Object.assign(new Error("Ship not found"), { status: 404 });
      if (!["docked", "idle"].includes(ship.status)) {
        throw Object.assign(new Error("Only docked or idle ships can refuel"), { status: 409 });
      }

      const [hubs] = await connection.execute(
        `SELECT b.slot_index AS slotIndex, b.fuel_stock AS fuelStock,
                p.name AS planetName, p.galaxy_id AS galaxyId
         FROM planet_buildings b
         JOIN planets p ON p.id = b.planet_id
         WHERE b.planet_id = ? AND b.building_type = 'fuel_factory'
           AND b.fuel_stock > 0
           ${isAdminUser(req.user) ? "" : `AND (
             p.owner_player_id = ?
             OR EXISTS (
               SELECT 1 FROM player_explored_systems e
               WHERE e.player_id = ? AND e.galaxy_id = p.galaxy_id
             )
           )`}
         ORDER BY b.fuel_stock DESC, b.slot_index
         LIMIT 1
         FOR UPDATE`,
        isAdminUser(req.user)
          ? [hubPlanetId]
          : [hubPlanetId, req.user.sub, req.user.sub],
      );
      const hub = hubs[0];
      if (!hub) throw Object.assign(new Error("This fuel hub is out of fuel or unavailable"), { status: 404 });
      if (Number(ship.locationPlanetId) !== hubPlanetId) {
        throw Object.assign(new Error("Ship must be docked at the selected fuel hub"), { status: 409 });
      }

      const quantity = Math.min(
        Number(ship.fuelCapacity) - Number(ship.fuel),
        Number(hub.fuelStock),
      );
      if (quantity <= 0) {
        throw Object.assign(new Error("Ship is already full or the hub has no fuel"), { status: 409 });
      }
      const totalCredits = quantity * FUEL_PRICE;
      const [debit] = await connection.execute(
        `UPDATE players SET credits = credits - ?
         WHERE id = ? AND credits >= ?`,
        [totalCredits, req.user.sub, totalCredits],
      );
      if (debit.affectedRows !== 1) {
        throw Object.assign(new Error("Insufficient credits to refuel this ship"), { status: 400 });
      }
      await connection.execute(
        `UPDATE ships SET fuel = fuel + ?
         WHERE id = ? AND player_id = ?`,
        [quantity, shipId, req.user.sub],
      );
      await connection.execute(
        `UPDATE planet_buildings SET fuel_stock = fuel_stock - ?
         WHERE planet_id = ? AND slot_index = ? AND fuel_stock >= ?`,
        [quantity, hubPlanetId, hub.slotIndex, quantity],
      );
      await connection.execute(
        `INSERT INTO wallet_transactions
          (player_id, transaction_type, resource, quantity, unit_price, total_credits, details)
         VALUES (?, 'refuel', 'Fuel', ?, ?, ?, ?)`,
        [
          req.user.sub,
          quantity,
          FUEL_PRICE,
          totalCredits,
          `${ship.name} · ${hub.planetName}`,
        ],
      );
      const [players] = await connection.execute(
        "SELECT credits FROM players WHERE id = ? LIMIT 1",
        [req.user.sub],
      );
      return { credits: Number(players[0].credits), shipId, fuel: Number(ship.fuel) + quantity };
    });
    const io = req.app.get("io");
    if (io) {
      io.to(req.user.sub).emit("player:update");
      io.to(req.user.sub).emit("fleet:update", { resources: ["ships"] });
    }
    return res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return handleDatabaseError(res, error, "Failed to refuel ship:");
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
