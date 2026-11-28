import express from "express";
import rateLimit from "express-rate-limit";
import { randomUUID } from "crypto";
import { authMiddleware } from "../auth.js";
import { executeQuery, withTransaction } from "../db.js";
import {
  deriveShipDesign,
  shipDesignValues,
  validateShipDesign,
} from "../services/shipDesign.js";

const router = express.Router();
const MAX_COORDINATE = 1_000_000;
router.use(authMiddleware, rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many fleet requests; try again shortly" },
}));

const mutationLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many fleet updates; try again shortly" },
});

function emitFleetUpdate(req, playerIds, resources) {
  const io = req.app.get("io");
  if (!io) throw new Error("Socket.IO server is not configured");

  for (const playerId of new Set(playerIds)) {
    io.to(playerId).emit("fleet:update", { resources });
  }
}

function reportError(res, error, context) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (error.code === "ER_DUP_ENTRY") {
    return res.status(409).json({ error: "That fleet name or ship assignment already exists" });
  }
  console.error(context, error);
  return res.status(500).json({ error: "Unable to process fleet request" });
}

function validateDestination(body) {
  const { destX, destY } = body;
  if (
    !Number.isFinite(destX) ||
    !Number.isFinite(destY) ||
    Math.abs(destX) > MAX_COORDINATE ||
    Math.abs(destY) > MAX_COORDINATE
  ) {
    return null;
  }
  const destName = typeof body.destName === "string" ? body.destName.trim() : "";
  if (destName.length > 120) return null;
  return {
    destX,
    destY,
    destName: destName || `(${destX}, ${destY})`,
  };
}

function createDomainError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

router.get("/ships", async (req, res) => {
  try {
    const ships = await executeQuery(
      `SELECT s.*, sc.class_name,
              COALESCE(s.design_name, sd.design_name) AS design_name,
              COALESCE(s.design_length_m, sd.length_m) AS length_m,
              COALESCE(s.design_beam_m, sd.beam_m) AS beam_m
       FROM ships s
       LEFT JOIN ship_classes sc ON s.class_id = sc.id
       LEFT JOIN ship_designs sd ON sd.id = s.design_id
       WHERE s.player_id = ? ORDER BY s.built_at DESC`,
      [req.user.sub],
    );
    return res.json({ ships, count: ships.length });
  } catch (error) {
    return reportError(res, error, "Failed to load ships:");
  }
});

router.get("/ship/:shipId", async (req, res) => {
  try {
    const ships = await executeQuery(
      `SELECT s.*, sc.class_name,
              COALESCE(s.design_name, sd.design_name) AS design_name,
              COALESCE(s.design_length_m, sd.length_m) AS length_m,
              COALESCE(s.design_beam_m, sd.beam_m) AS beam_m
       FROM ships s
       LEFT JOIN ship_classes sc ON s.class_id = sc.id
       LEFT JOIN ship_designs sd ON sd.id = s.design_id
       WHERE s.id = ? AND s.player_id = ?
       LIMIT 1`,
      [req.params.shipId, req.user.sub],
    );
    if (ships.length === 0) return res.status(404).json({ error: "Ship not found" });

    const upgrades = await executeQuery(
      "SELECT * FROM ship_upgrades WHERE ship_id = ?",
      [req.params.shipId],
    );
    return res.json({ ship: ships[0], upgrades });
  } catch (error) {
    return reportError(res, error, "Failed to load ship details:");
  }
});

router.get("/classes", async (_req, res) => {
  try {
    const classes = await executeQuery(
      "SELECT * FROM ship_classes ORDER BY base_attack DESC",
    );
    return res.json({ classes });
  } catch (error) {
    return reportError(res, error, "Failed to load ship classes:");
  }
});

router.get("/designs", async (req, res) => {
  try {
    const designs = await executeQuery(
      `SELECT d.*, sc.class_name
       FROM ship_designs d
       JOIN ship_classes sc ON sc.id = d.class_id
       WHERE d.player_id = ?
       ORDER BY d.updated_at DESC`,
      [req.user.sub],
    );
    return res.json({ designs });
  } catch (error) {
    return reportError(res, error, "Failed to load ship designs:");
  }
});

router.post("/designs", mutationLimit, async (req, res) => {
  try {
    const validated = validateShipDesign(req.body);
    const [shipClass] = await executeQuery(
      "SELECT * FROM ship_classes WHERE id = ? LIMIT 1",
      [validated.classId],
    );
    if (!shipClass) throw createDomainError(404, "Ship class not found");

    const designId = randomUUID();
    const values = shipDesignValues(req.user.sub, shipClass, validated);
    await executeQuery(
      `INSERT INTO ship_designs
        (id, player_id, class_id, design_name, size_level, engine_level, armor_level,
         weapon_level, cargo_level, length_m, beam_m, budget_points, points_used,
         hp_max, shield_max, attack, defense, cargo_capacity, crew_capacity,
         speed_rating, build_cost, build_time_minutes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [designId, ...values],
    );
    const [design] = await executeQuery(
      `SELECT d.*, sc.class_name FROM ship_designs d
       JOIN ship_classes sc ON sc.id = d.class_id
       WHERE d.id = ? AND d.player_id = ?`,
      [designId, req.user.sub],
    );
    return res.status(201).json({ design });
  } catch (error) {
    return reportError(res, error, "Failed to save ship design:");
  }
});

router.put("/designs/:designId", mutationLimit, async (req, res) => {
  try {
    const validated = validateShipDesign(req.body);
    const [shipClass] = await executeQuery(
      "SELECT * FROM ship_classes WHERE id = ? LIMIT 1",
      [validated.classId],
    );
    if (!shipClass) throw createDomainError(404, "Ship class not found");
    const values = shipDesignValues(req.user.sub, shipClass, validated);
    const [result] = await executeQuery(
      `UPDATE ship_designs SET
         class_id = ?, design_name = ?, size_level = ?, engine_level = ?,
         armor_level = ?, weapon_level = ?, cargo_level = ?, length_m = ?,
         beam_m = ?, budget_points = ?, points_used = ?, hp_max = ?,
         shield_max = ?, attack = ?, defense = ?, cargo_capacity = ?,
         crew_capacity = ?, speed_rating = ?, build_cost = ?, build_time_minutes = ?
       WHERE id = ? AND player_id = ?`,
      [...values.slice(1), req.params.designId, req.user.sub],
    );
    if (result.affectedRows === 0) {
      const [existing] = await executeQuery(
        "SELECT id FROM ship_designs WHERE id = ? AND player_id = ?",
        [req.params.designId, req.user.sub],
      );
      if (existing.length === 0) throw createDomainError(404, "Ship design not found");
    }
    const [design] = await executeQuery(
      `SELECT d.*, sc.class_name FROM ship_designs d
       JOIN ship_classes sc ON sc.id = d.class_id
       WHERE d.id = ? AND d.player_id = ?`,
      [req.params.designId, req.user.sub],
    );
    return res.json({ design });
  } catch (error) {
    return reportError(res, error, "Failed to update ship design:");
  }
});

router.delete("/designs/:designId", mutationLimit, async (req, res) => {
  try {
    const [ships] = await executeQuery(
      "SELECT id FROM ships WHERE design_id = ? AND player_id = ? LIMIT 1",
      [req.params.designId, req.user.sub],
    );
    if (ships.length > 0) throw createDomainError(409, "This design is used by a ship and cannot be deleted");
    const [result] = await executeQuery(
      "DELETE FROM ship_designs WHERE id = ? AND player_id = ?",
      [req.params.designId, req.user.sub],
    );
    if (result.affectedRows === 0) throw createDomainError(404, "Ship design not found");
    return res.json({ success: true });
  } catch (error) {
    return reportError(res, error, "Failed to delete ship design:");
  }
});

router.post("/build", mutationLimit, async (req, res) => {
  const classId = req.body?.classId;
  const designId = typeof req.body?.designId === "string" ? req.body.designId : "";
  const hasClassId = req.body?.classId !== undefined;
  const shipName = typeof req.body?.shipName === "string" ? req.body.shipName.trim() : "";
  if ((designId && hasClassId) || (!designId && (!Number.isSafeInteger(classId) || classId < 1))) {
    return res.status(400).json({ error: "Provide either a valid classId or designId" });
  }
  if (!shipName || shipName.length > 64 || /[\u0000-\u001f\u007f]/.test(shipName)) {
    return res.status(400).json({ error: "Ship name must be 1-64 printable characters" });
  }

  try {
    const shipId = randomUUID();
    const result = await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
      const [homeworlds] = await connection.execute(
        `SELECT p.name, p.orbit_x, p.orbit_y
         FROM planets p
         WHERE p.owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      );
      if (homeworlds.length === 0) {
        throw new Error("Player does not have an assigned starting planet");
      }

      let design = null;
      let shipClass;
      if (designId) {
        const [designRows] = await connection.execute(
          `SELECT d.*, sc.class_name,
                  sc.base_hp AS class_base_hp,
                  sc.base_shield AS class_base_shield,
                  sc.base_attack AS class_base_attack,
                  sc.base_defense AS class_base_defense,
                  sc.base_cargo AS class_base_cargo,
                  sc.crew_capacity AS class_crew_capacity,
                  sc.build_cost AS class_build_cost,
                  sc.build_time_minutes AS class_build_time_minutes
           FROM ship_designs d
           JOIN ship_classes sc ON sc.id = d.class_id
           WHERE d.id = ? AND d.player_id = ?
           LIMIT 1`,
          [designId, req.user.sub],
        );
        design = designRows[0];
        shipClass = design ? {
          ...design,
          base_hp: design.class_base_hp,
          base_shield: design.class_base_shield,
          base_attack: design.class_base_attack,
          base_defense: design.class_base_defense,
          base_cargo: design.class_base_cargo,
          crew_capacity: design.class_crew_capacity,
          build_cost: design.class_build_cost,
          build_time_minutes: design.class_build_time_minutes,
        } : null;
      } else {
        const [classRows] = await connection.execute(
          "SELECT * FROM ship_classes WHERE id = ? LIMIT 1",
          [classId],
        );
        shipClass = classRows[0];
      }
      if (!shipClass) throw createDomainError(404, "Ship class not found");
      const derived = design ? deriveShipDesign(shipClass, {
        sizeLevel: design.size_level,
        engineLevel: design.engine_level,
        armorLevel: design.armor_level,
        weaponLevel: design.weapon_level,
        cargoLevel: design.cargo_level,
      }) : {
        hpMax: shipClass.base_hp,
        shieldMax: shipClass.base_shield,
        attack: shipClass.base_attack,
        defense: shipClass.base_defense,
        cargoCapacity: shipClass.base_cargo,
        crewCapacity: shipClass.crew_capacity,
        speedRating: 10,
        buildCost: shipClass.build_cost,
        buildTimeMinutes: shipClass.build_time_minutes,
      };

      const [debit] = await connection.execute(
        `UPDATE players SET credits = credits - ?
         WHERE id = ? AND credits >= ?`,
        [derived.buildCost, req.user.sub, derived.buildCost],
      );
      if (debit.affectedRows !== 1) {
        throw createDomainError(400, "Insufficient credits to build this ship");
      }

      await connection.execute(
        `INSERT INTO ships
          (id, player_id, class_id, design_id, design_name, design_length_m, design_beam_m,
           name, status, hp, hp_max, shield, shield_max,
           attack, defense, speed_rating, cargo_capacity, crew_count, built_at, location_x, location_y, location_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'building', ?, ?, ?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MINUTE, ?, ?), ?, ?, ?)`,
        [
          shipId,
          req.user.sub,
          design?.class_id ?? classId,
          designId || null,
          design?.design_name ?? null,
          design?.length_m ?? null,
          design?.beam_m ?? null,
          shipName,
          derived.hpMax,
          derived.hpMax,
          derived.shieldMax,
          derived.shieldMax,
          derived.attack,
          derived.defense,
          derived.speedRating,
          derived.cargoCapacity,
          derived.crewCapacity,
          derived.buildTimeMinutes,
          clockRows[0].game_time_at,
          homeworlds[0].orbit_x,
          homeworlds[0].orbit_y,
          homeworlds[0].name,
        ],
      );
      return { ...shipClass, ...derived, classId: design?.class_id ?? shipClass.id };
    });

    emitFleetUpdate(req, [req.user.sub], ["ships"]);
    return res.status(201).json({
      success: true,
      message: `Ship '${shipName}' is being built. Ready in ${result.buildTimeMinutes} minutes.`,
      ship: {
        id: shipId,
        name: shipName,
        classId: result.classId,
        className: result.class_name,
        designId: designId || null,
        status: "building",
        buildTime: result.buildTimeMinutes,
      },
    });
  } catch (error) {
    return reportError(res, error, "Failed to build ship:");
  }
});

router.get("/fleets", async (req, res) => {
  try {
    const fleets = await executeQuery(
      `SELECT f.*, COUNT(fs.ship_id) AS ship_count
       FROM fleets f
       LEFT JOIN fleet_ships fs ON f.id = fs.fleet_id
       WHERE f.player_id = ?
       GROUP BY f.id
       ORDER BY f.created_at DESC`,
      [req.user.sub],
    );
    return res.json({ fleets });
  } catch (error) {
    return reportError(res, error, "Failed to load fleets:");
  }
});

router.post("/fleet/create", mutationLimit, async (req, res) => {
  const fleetName = typeof req.body?.fleetName === "string" ? req.body.fleetName.trim() : "";
  const formation = req.body?.formation || "line";
  if (!fleetName || fleetName.length > 64) {
    return res.status(400).json({ error: "Fleet name must be 1-64 characters" });
  }
  if (!["line", "wedge", "sphere", "loose"].includes(formation)) {
    return res.status(400).json({ error: "Invalid fleet formation" });
  }

  try {
    const fleetId = randomUUID();
    await executeQuery(
      "INSERT INTO fleets (id, player_id, fleet_name, formation) VALUES (?, ?, ?, ?)",
      [fleetId, req.user.sub, fleetName, formation],
    );
    emitFleetUpdate(req, [req.user.sub], ["fleets"]);
    return res.status(201).json({
      success: true,
      message: `Fleet '${fleetName}' created successfully`,
      fleet: { id: fleetId, name: fleetName, formation },
    });
  } catch (error) {
    return reportError(res, error, "Failed to create fleet:");
  }
});

router.post("/fleet/:fleetId/add-ship", mutationLimit, async (req, res) => {
  const shipId = typeof req.body?.shipId === "string" ? req.body.shipId : "";
  if (!shipId) return res.status(400).json({ error: "shipId is required" });

  try {
    await withTransaction(async (connection) => {
      const [fleets] = await connection.execute(
        "SELECT id FROM fleets WHERE id = ? AND player_id = ? FOR UPDATE",
        [req.params.fleetId, req.user.sub],
      );
      if (fleets.length === 0) throw createDomainError(404, "Fleet not found");

      const [ships] = await connection.execute(
        "SELECT id FROM ships WHERE id = ? AND player_id = ? FOR UPDATE",
        [shipId, req.user.sub],
      );
      if (ships.length === 0) throw createDomainError(404, "Ship not found");

      await connection.execute(
        "INSERT INTO fleet_ships (fleet_id, ship_id) VALUES (?, ?)",
        [req.params.fleetId, shipId],
      );
    });

    emitFleetUpdate(req, [req.user.sub], ["ships", "fleets"]);
    return res.json({ success: true, message: "Ship added to fleet" });
  } catch (error) {
    return reportError(res, error, "Failed to add ship to fleet:");
  }
});

router.post("/move", mutationLimit, async (req, res) => {
  const destination = validateDestination(req.body || {});
  const shipId = typeof req.body?.shipId === "string" ? req.body.shipId : "";
  const fleetId = typeof req.body?.fleetId === "string" ? req.body.fleetId : "";
  if (!destination) {
    return res.status(400).json({ error: "Valid destination coordinates and name are required" });
  }
  if (Boolean(shipId) === Boolean(fleetId)) {
    return res.status(400).json({ error: "Provide either shipId or fleetId" });
  }

  try {
    const result = await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");

      let ships;
      if (shipId) {
        [ships] = await connection.execute(
          `SELECT id, location_x, location_y, status, speed_rating
           FROM ships
           WHERE id = ? AND player_id = ?
           FOR UPDATE`,
          [shipId, req.user.sub],
        );
        if (ships.length === 0) throw createDomainError(404, "Ship not found");
      } else {
        const [fleets] = await connection.execute(
          "SELECT id FROM fleets WHERE id = ? AND player_id = ? FOR UPDATE",
          [fleetId, req.user.sub],
        );
        if (fleets.length === 0) throw createDomainError(404, "Fleet not found");

        [ships] = await connection.execute(
          `SELECT s.id, s.location_x, s.location_y, s.status, s.speed_rating
           FROM fleet_ships fs
           JOIN ships s ON s.id = fs.ship_id
           WHERE fs.fleet_id = ? AND s.player_id = ?
           ORDER BY s.id
           FOR UPDATE`,
          [fleetId, req.user.sub],
        );
        if (ships.length === 0) throw createDomainError(400, "Fleet has no ships");
      }

      const busyShip = ships.find(({ status }) => !["docked", "idle"].includes(status));
      if (busyShip) {
        throw createDomainError(409, "All ships must be docked or idle before moving");
      }

      let maxTravelMinutes = 1;
      let shipDistance = null;
      for (const ship of ships) {
        const distance = Math.hypot(
          destination.destX - Number(ship.location_x),
          destination.destY - Number(ship.location_y),
        );
        if (shipId) shipDistance = Math.ceil(distance);
        const travelMinutes = Math.max(1, Math.ceil(distance / Math.max(1, Number(ship.speed_rating) || 10)));
        maxTravelMinutes = Math.max(maxTravelMinutes, travelMinutes);

        await connection.execute(
          `INSERT INTO fleet_movements
            (player_id, fleet_id, ship_id, destination_x, destination_y,
             destination_name, distance, estimated_arrival, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MINUTE, ?, ?), 'moving')`,
          [
            req.user.sub,
            fleetId || null,
            ship.id,
            destination.destX,
            destination.destY,
            destination.destName,
            Math.ceil(distance),
            travelMinutes,
            clockRows[0].game_time_at,
          ],
        );
        await connection.execute(
          `UPDATE ships
           SET status = 'moving', destination_x = ?, destination_y = ?, destination_name = ?
           WHERE id = ? AND player_id = ?`,
          [destination.destX, destination.destY, destination.destName, ship.id, req.user.sub],
        );
      }
      return { shipCount: ships.length, maxTravelMinutes, shipDistance };
    });

    emitFleetUpdate(req, [req.user.sub], ["ships", "mining"]);
    const message = `Fleet en route to ${destination.destName}`;
    return res.json({
      success: true,
      message: shipId ? `Ship en route to ${destination.destName}` : message,
      estimatedTime: `${result.maxTravelMinutes} minutes`,
      ...(shipId
        ? { distance: result.shipDistance }
        : { shipsMoving: result.shipCount }),
    });
  } catch (error) {
    return reportError(res, error, "Failed to move fleet:");
  }
});

router.get("/nearby", async (req, res) => {
  const range = req.query.range === undefined ? 100 : Number(req.query.range);
  if (!Number.isFinite(range) || range < 0 || range > MAX_COORDINATE) {
    return res.status(400).json({ error: "range must be between 0 and 1000000" });
  }

  try {
    const nearbyPlayers = await executeQuery(
      `SELECT p.id, p.username, COUNT(DISTINCT s.id) AS ship_count,
              MIN(SQRT(POW(s.location_x - mine.location_x, 2)
                       + POW(s.location_y - mine.location_y, 2))) AS distance
       FROM ships mine
       JOIN ships s
         ON s.player_id <> mine.player_id
        AND s.status NOT IN ('docked', 'building')
        AND s.location_x BETWEEN mine.location_x - ? AND mine.location_x + ?
        AND s.location_y BETWEEN mine.location_y - ? AND mine.location_y + ?
       JOIN players p ON p.id = s.player_id
       WHERE mine.player_id = ?
         AND mine.status NOT IN ('docked', 'building')
       GROUP BY p.id, p.username
       HAVING distance <= ?
       ORDER BY distance
       LIMIT 50`,
      [range, range, range, range, req.user.sub, range],
    );
    return res.json({
      nearbyPlayers: nearbyPlayers.map((player) => ({
        id: player.id,
        username: player.username,
        ship_count: Number(player.ship_count),
        distance: Number(player.distance),
      })),
      scanRange: range,
    });
  } catch (error) {
    return reportError(res, error, "Failed to scan nearby players:");
  }
});

router.post("/engage", mutationLimit, async (req, res) => {
  const targetPlayerId = typeof req.body?.targetPlayerId === "string"
    ? req.body.targetPlayerId
    : "";
  const attackingFleetId = typeof req.body?.attackingFleetId === "string"
    ? req.body.attackingFleetId
    : "";
  if (!targetPlayerId || !attackingFleetId) {
    return res.status(400).json({ error: "targetPlayerId and attackingFleetId are required" });
  }
  if (targetPlayerId === req.user.sub) {
    return res.status(400).json({ error: "You cannot target your own account" });
  }

  try {
    const engagementId = randomUUID();
    const defenderFleetId = await withTransaction(async (connection) => {
      const [attackingFleets] = await connection.execute(
        `SELECT f.id
         FROM fleets f
         JOIN fleet_ships fs ON fs.fleet_id = f.id
         WHERE f.id = ? AND f.player_id = ?
         LIMIT 1
         FOR UPDATE`,
        [attackingFleetId, req.user.sub],
      );
      if (attackingFleets.length === 0) {
        throw createDomainError(404, "Fleet not found or contains no ships");
      }

      const [targets] = await connection.execute(
        "SELECT id FROM players WHERE id = ? LIMIT 1",
        [targetPlayerId],
      );
      if (targets.length === 0) throw createDomainError(404, "Target player not found");

      const [defenderFleets] = await connection.execute(
        "SELECT id FROM fleets WHERE player_id = ? ORDER BY created_at LIMIT 1",
        [targetPlayerId],
      );
      const selectedDefenderFleetId = defenderFleets[0]?.id || null;
      await connection.execute(
        `INSERT INTO pvp_engagements
          (id, attacker_player_id, attacker_fleet_id, defender_player_id, defender_fleet_id, status)
         VALUES (?, ?, ?, ?, ?, 'initiated')`,
        [engagementId, req.user.sub, attackingFleetId, targetPlayerId, selectedDefenderFleetId],
      );
      return selectedDefenderFleetId;
    });

    emitFleetUpdate(req, [req.user.sub, targetPlayerId], ["engagements"]);
    return res.status(201).json({
      success: true,
      message: "PvP engagement initiated",
      engagementId,
      defenderFleetId,
      status: "Awaiting defender response...",
    });
  } catch (error) {
    return reportError(res, error, "Failed to initiate engagement:");
  }
});

router.get("/engagements", async (req, res) => {
  try {
    const engagements = await executeQuery(
      `SELECT e.*, ap.username AS attacker_name, dp.username AS defender_name
       FROM pvp_engagements e
       JOIN players ap ON e.attacker_player_id = ap.id
       JOIN players dp ON e.defender_player_id = dp.id
       WHERE (e.attacker_player_id = ? OR e.defender_player_id = ?)
         AND e.status IN ('initiated', 'active')
       ORDER BY e.battle_start DESC`,
      [req.user.sub, req.user.sub],
    );
    return res.json({ engagements, count: engagements.length });
  } catch (error) {
    return reportError(res, error, "Failed to load engagements:");
  }
});

export default router;
