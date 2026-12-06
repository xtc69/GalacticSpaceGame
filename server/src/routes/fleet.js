import express from "express";
import rateLimit from "express-rate-limit";
import { randomUUID } from "crypto";
import { authMiddleware } from "../auth.js";
import { executeQuery, GALAXY_COUNT, withTransaction } from "../db.js";
import {
  deriveShipDesign,
  shipDesignValues,
  validateShipDesign,
} from "../services/shipDesign.js";
import { awardExperience } from "../services/experience.js";
import { getBuildTimeMultiplier, getShipSlots } from "../services/shipSlots.js";
import { consumeTravelFuel, getTravelFuelCost } from "../services/travelFuel.js";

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
    io.to(playerId).emit("player:update");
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

function requireTravelFuel(ship, fuelCost) {
  const fuel = Number(ship.fuel);
  if (!Number.isSafeInteger(fuel) || fuel < 0) throw new Error("Ship fuel is invalid");
  if (fuel < fuelCost) throw createDomainError(409, `Not enough fuel: this trip requires ${fuelCost}`);
}

async function stopMiningOnTravel(connection, playerId, shipId) {
  await connection.execute(
    "DELETE FROM player_mining_targets WHERE player_id = ? AND ship_id = ?",
    [playerId, shipId],
  );
}

router.get("/slots", async (req, res) => {
  try {
    return res.json(await getShipSlots(executeQuery, req.user.sub));
  } catch (error) {
    return reportError(res, error, "Failed to load ship slots:");
  }
});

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
    const slots = await getShipSlots(executeQuery, req.user.sub);
    return res.json({ ships, count: ships.length, slots });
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

router.get("/inventory", async (req, res) => {
  try {
    const items = await executeQuery(
      `SELECT i.id, i.item_key AS itemKey, d.name, d.item_level AS itemLevel
       FROM player_items i JOIN item_definitions d ON d.item_key = i.item_key
       WHERE i.player_id = ? AND i.equipped_ship_id IS NULL ORDER BY d.name, i.id`,
      [req.user.sub],
    );
    return res.json({ items });
  } catch (error) {
    return reportError(res, error, "Failed to load item inventory:");
  }
});

router.put("/ship/:shipId/mining-tool", mutationLimit, async (req, res) => {
  const { equipped, itemId } = req.body ?? {};
  if (typeof equipped !== "boolean") {
    return res.status(400).json({ error: "equipped must be a boolean" });
  }
  if (itemId !== undefined && (typeof itemId !== "string" || !itemId)) {
    return res.status(400).json({ error: "itemId must be a non-empty string" });
  }

  try {
    await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
      const [ships] = await connection.execute(
        `SELECT id, status, mining_tool, laser_cutter_owned
         FROM ships WHERE id = ? AND player_id = ? FOR UPDATE`,
        [req.params.shipId, req.user.sub],
      );
      const ship = ships[0];
      if (!ship) throw createDomainError(404, "Ship not found");
      if (!["docked", "idle"].includes(ship.status)) {
        throw createDomainError(409, "The ship must be docked or idle to refit");
      }
      const nextTool = equipped ? "laser_cutter" : null;
      if (ship.mining_tool === nextTool) return;
      if (ship.mining_tool && ship.mining_tool !== "laser_cutter") {
        throw createDomainError(409, "Remove the existing mining tool first");
      }
      const [items] = await connection.execute(
        `SELECT id FROM player_items
         WHERE player_id = ? AND item_key = 'laser_cutter'
           AND ${equipped ? "equipped_ship_id IS NULL" : "equipped_ship_id = ?"}
           ${equipped && itemId ? "AND id = ?" : ""}
         ORDER BY id LIMIT 1 FOR UPDATE`,
        [req.user.sub, ...(!equipped ? [ship.id] : []), ...(equipped && itemId ? [itemId] : [])],
      );
      if (!items.length) throw createDomainError(409, equipped ? "No laser cutter is available in your inventory" : "Equipped laser cutter not found");
      await connection.execute(
        "UPDATE player_items SET equipped_ship_id = ? WHERE id = ? AND player_id = ?",
        [equipped ? ship.id : null, items[0].id, req.user.sub],
      );
      await connection.execute(
        "UPDATE ships SET mining_tool = ? WHERE id = ? AND player_id = ?",
        [nextTool, ship.id, req.user.sub],
      );
      await connection.execute(
        `UPDATE planet_mining pm
         JOIN player_mining_targets t ON t.player_id = pm.player_id AND t.ship_id = ?
         JOIN planet_rocks r ON r.id = t.rock_id AND r.planet_id = pm.planet_id
         SET pm.last_cycle_at = ?
         WHERE pm.player_id = ?`,
        [ship.id, clockRows[0].game_time_at, req.user.sub],
      );
    });
    emitFleetUpdate(req, [req.user.sub], ["ships", "mining"]);
    return res.json({ success: true });
  } catch (error) {
    return reportError(res, error, "Failed to refit mining tool:");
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
    await withTransaction(async (connection) => {
      await connection.execute(
        `INSERT INTO ship_designs
          (id, player_id, class_id, design_name, size_level, engine_level, armor_level,
           weapon_level, cargo_level, fuel_level, length_m, beam_m, budget_points, points_used,
           hp_max, shield_max, attack, defense, cargo_capacity, crew_capacity,
           speed_rating, build_cost, build_time_minutes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [designId, ...values],
      );
      await awardExperience(connection, req.user.sub, "shipDesign");
    });
    const [design] = await executeQuery(
      `SELECT d.*, sc.class_name FROM ship_designs d
       JOIN ship_classes sc ON sc.id = d.class_id
       WHERE d.id = ? AND d.player_id = ?`,
      [designId, req.user.sub],
    );
    emitFleetUpdate(req, [req.user.sub], ["ships"]);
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
         armor_level = ?, weapon_level = ?, cargo_level = ?, fuel_level = ?, length_m = ?,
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
        `SELECT p.id AS planetId, p.name, p.orbit_x, p.orbit_y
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
      await connection.execute("SELECT id FROM players WHERE id = ? FOR UPDATE", [req.user.sub]);
      const run = async (sql, params) => (await connection.execute(sql, params))[0];
      const slots = await getShipSlots(run, req.user.sub);
      const [owned] = await connection.execute("SELECT COUNT(*) AS n FROM ships WHERE player_id = ?", [req.user.sub]);
      if (Number(owned[0].n) >= slots.total) {
        throw createDomainError(409, "No free ship slot. Research Shipyard Berths to unlock more.");
      }
      const derived = design ? deriveShipDesign(shipClass, {
        sizeLevel: design.size_level,
        engineLevel: design.engine_level,
        armorLevel: design.armor_level,
        weaponLevel: design.weapon_level,
        cargoLevel: design.cargo_level,
        fuelLevel: design.fuel_level,
      }) : {
        hpMax: shipClass.base_hp,
        shieldMax: shipClass.base_shield,
        attack: shipClass.base_attack,
        defense: shipClass.base_defense,
        cargoCapacity: shipClass.base_cargo,
        crewCapacity: shipClass.crew_capacity,
        speedRating: 10,
        fuelCapacity: 1000,
        buildCost: shipClass.build_cost,
        buildTimeMinutes: shipClass.build_time_minutes,
      };

      const buildMultiplier = await getBuildTimeMultiplier(run, req.user.sub);
      derived.buildTimeMinutes = Math.max(1, Math.round(derived.buildTimeMinutes * buildMultiplier));

      const [debit] = await connection.execute(
        [derived.buildCost, req.user.sub, derived.buildCost],
      );
      if (debit.affectedRows !== 1) {
        throw createDomainError(400, "Insufficient credits to build this ship");
      }

      await connection.execute(
        `INSERT INTO ships
          (id, player_id, class_id, design_id, design_name, design_length_m, design_beam_m,
           name, status, hp, hp_max, shield, shield_max,
           attack, defense, speed_rating, cargo_capacity, crew_count, fuel, fuel_capacity, built_at,
           location_x, location_y, location_name, location_planet_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'building', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MINUTE, ?, ?), ?, ?, ?, ?)`,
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
          derived.fuelCapacity,
          derived.fuelCapacity,
          derived.buildTimeMinutes,
          clockRows[0].game_time_at,
          homeworlds[0].orbit_x,
          homeworlds[0].orbit_y,
          homeworlds[0].name,
          homeworlds[0].planetId,
        ],
      );
      await connection.execute(
        `INSERT INTO wallet_transactions
          (player_id, transaction_type, resource, quantity, unit_price, total_credits, details)
         VALUES (?, 'purchase', 'Ship construction', 1, ?, ?, ?)`,
        [req.user.sub, derived.buildCost, derived.buildCost, shipName],
      );
      await awardExperience(connection, req.user.sub, "shipBuild");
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
    await withTransaction(async (connection) => {
      await connection.execute(
        "INSERT INTO fleets (id, player_id, fleet_name, formation) VALUES (?, ?, ?, ?)",
        [fleetId, req.user.sub, fleetName, formation],
      );
      await awardExperience(connection, req.user.sub, "fleetCreate");
    });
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
      await awardExperience(connection, req.user.sub, "fleetAddShip");
    });

    emitFleetUpdate(req, [req.user.sub], ["ships", "fleets"]);
    return res.json({ success: true, message: "Ship added to fleet" });
  } catch (error) {
    return reportError(res, error, "Failed to add ship to fleet:");
  }
});

router.post("/move/planet", mutationLimit, async (req, res) => {
  const { shipId, galaxyId, planetNumber, speed = "warp" } = req.body ?? {};
  if (typeof shipId !== "string" || !shipId
      || !Number.isInteger(galaxyId) || galaxyId < 1 || galaxyId > GALAXY_COUNT
      || !Number.isInteger(planetNumber) || planetNumber < 1 || planetNumber > 10
      || !["warp", "slow"].includes(speed)) {
    return res.status(400).json({ error: "Choose a ship and valid planet" });
  }
  try {
    const result = await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const [ships] = await connection.execute(
        `SELECT s.id, s.status, s.speed_rating, s.fuel, s.location_planet_id,
                p.galaxy_id AS source_galaxy, p.orbit_x, p.orbit_y,
                g.map_x, g.map_y
         FROM ships s
         LEFT JOIN planets p ON p.id = s.location_planet_id
         LEFT JOIN galaxies g ON g.id = p.galaxy_id
         WHERE s.id = ? AND s.player_id = ? LIMIT 1 FOR UPDATE`,
        [shipId, req.user.sub],
      );
      const ship = ships[0];
      if (!ship) throw createDomainError(404, "Ship not found");
      if (!["docked", "idle"].includes(ship.status)) throw createDomainError(409, "The ship must be docked or idle");
      if (!ship.location_planet_id) throw createDomainError(409, "Return the ship to a tracked planet before setting a planet destination");
      const [planets] = await connection.execute(
        `SELECT p.id, p.name, p.galaxy_id, p.orbit_x, p.orbit_y, g.map_x, g.map_y
         FROM planets p JOIN galaxies g ON g.id = p.galaxy_id
         WHERE p.galaxy_id = ? AND p.planet_number = ?
           AND (p.owner_player_id = ? OR EXISTS (
             SELECT 1 FROM player_surveyed_systems ps
             WHERE ps.player_id = ? AND ps.galaxy_id = p.galaxy_id
           ))
         LIMIT 1`,
        [galaxyId, planetNumber, req.user.sub, req.user.sub],
      );
      const planet = planets[0];
      if (!planet) throw createDomainError(404, "Survey this system before flying to the planet");
      if (Number(ship.location_planet_id) === Number(planet.id)) {
        return { alreadyThere: true, name: planet.name, distance: 0, minutes: 0 };
      }
      const sameSystem = Number(ship.source_galaxy) === Number(planet.galaxy_id);
      const distance = sameSystem
        ? Math.hypot(Number(planet.orbit_x) - Number(ship.orbit_x), Number(planet.orbit_y) - Number(ship.orbit_y))
        : Math.hypot(Number(planet.map_x) - Number(ship.map_x), Number(planet.map_y) - Number(ship.map_y));
      const fuelCost = getTravelFuelCost(distance, speed);
      requireTravelFuel(ship, fuelCost);
      const minutes = Math.max(1, Math.ceil(distance / Math.max(1, Number(ship.speed_rating) || 10))) * (speed === "slow" ? 2 : 1);
      await connection.execute(
        `INSERT INTO fleet_movements
          (player_id, ship_id, destination_x, destination_y, destination_name,
           destination_planet_id, distance, estimated_arrival, started_game_at, fuel_total, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MINUTE, ?, ?), ?, ?, 'moving')`,
        [req.user.sub, ship.id, planet.orbit_x, planet.orbit_y, planet.name,
          planet.id, Math.ceil(distance), minutes, clock[0].game_time_at, clock[0].game_time_at, fuelCost],
      );
      await connection.execute(
        `UPDATE ships SET status = 'moving', destination_x = ?, destination_y = ?, destination_name = ?
         WHERE id = ? AND player_id = ?`,
        [planet.orbit_x, planet.orbit_y, planet.name, ship.id, req.user.sub],
      );
      await stopMiningOnTravel(connection, req.user.sub, ship.id);
      return { alreadyThere: false, name: planet.name, distance: Math.ceil(distance), minutes, fuelCost };
    });
    if (!result.alreadyThere) emitFleetUpdate(req, [req.user.sub], ["ships", "mining"]);
    return res.json({
      success: true,
      message: result.alreadyThere ? `Ship is already at ${result.name}` : `Ship en route to ${result.name}`,
      distance: result.distance,
      estimatedTime: `${result.minutes} minutes`,
      fuelCost: result.fuelCost ?? 0,
    });
  } catch (error) {
    return reportError(res, error, "Failed to move ship to planet:");
  }
});

router.post("/move/stop", mutationLimit, async (req, res) => {
  const { shipId } = req.body ?? {};
  if (typeof shipId !== "string" || !shipId) return res.status(400).json({ error: "Choose a ship" });
  try {
    await withTransaction(async (connection) => {
      const [clock] = await connection.execute("SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE");
      if (!clock.length) throw new Error("Simulation clock is unavailable");
      const [ships] = await connection.execute(
        "SELECT id, status, location_planet_id FROM ships WHERE id = ? AND player_id = ? FOR UPDATE",
        [shipId, req.user.sub],
      );
      if (!ships.length) throw createDomainError(404, "Ship not found");
      if (ships[0].status !== "moving") throw createDomainError(409, "The ship is not traveling");
      if (!ships[0].location_planet_id) throw createDomainError(409, "This journey has no tracked departure planet");
      const [movements] = await connection.execute(
        "SELECT id FROM fleet_movements WHERE ship_id = ? AND player_id = ? AND status = 'moving' ORDER BY id DESC LIMIT 1 FOR UPDATE",
        [shipId, req.user.sub],
      );
      if (!movements.length) throw createDomainError(409, "Active journey not found");
      const movementId = Number(movements[0].id);
      await consumeTravelFuel(connection, clock[0].game_time_at, movementId);
      await connection.execute("UPDATE fleet_movements SET status = 'cancelled' WHERE id = ?", [movementId]);
      await connection.execute(
        `UPDATE ships SET status = 'idle', destination_x = NULL, destination_y = NULL, destination_name = NULL
         WHERE id = ? AND player_id = ?`,
        [shipId, req.user.sub],
      );
      await connection.execute(
        `UPDATE planet_mining pm
         JOIN player_mining_targets t ON t.player_id = pm.player_id AND t.ship_id = ?
         SET pm.last_cycle_at = ?
         WHERE pm.player_id = ? AND pm.planet_id = ?`,
        [shipId, clock[0].game_time_at, req.user.sub, ships[0].location_planet_id],
      );
    });
    emitFleetUpdate(req, [req.user.sub], ["ships", "mining"]);
    return res.json({ success: true, message: "Journey stopped; ship returned to its departure planet" });
  } catch (error) {
    return reportError(res, error, "Failed to stop ship:");
  }
});

router.post("/move", mutationLimit, async (req, res) => {
  const destination = validateDestination(req.body || {});
  const shipId = typeof req.body?.shipId === "string" ? req.body.shipId : "";
  const fleetId = typeof req.body?.fleetId === "string" ? req.body.fleetId : "";
  const speed = req.body?.speed ?? "warp";
  if (!destination) {
    return res.status(400).json({ error: "Valid destination coordinates and name are required" });
  }
  if (Boolean(shipId) === Boolean(fleetId)) {
    return res.status(400).json({ error: "Provide either shipId or fleetId" });
  }
  if (!["warp", "slow"].includes(speed)) return res.status(400).json({ error: "Choose a valid travel speed" });

  try {
    const result = await withTransaction(async (connection) => {
      const [clockRows] = await connection.execute(
        "SELECT game_time_at FROM game_clock WHERE id = 1 FOR UPDATE",
      );
      if (clockRows.length === 0) throw new Error("Simulation clock is unavailable");
      const [homeworlds] = await connection.execute(
        `SELECT id, name, orbit_x, orbit_y
         FROM planets
         WHERE owner_player_id = ?
         LIMIT 1`,
        [req.user.sub],
      );
      const homeworld = homeworlds[0];
      const destinationPlanetId = homeworld
        && destination.destName === homeworld.name
        && Math.abs(destination.destX - Number(homeworld.orbit_x)) < 0.01
        && Math.abs(destination.destY - Number(homeworld.orbit_y)) < 0.01
        ? Number(homeworld.id)
        : null;

      let ships;
      if (shipId) {
        [ships] = await connection.execute(
          `SELECT id, location_x, location_y, status, speed_rating, fuel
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
          `SELECT s.id, s.location_x, s.location_y, s.status, s.speed_rating, s.fuel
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
        const fuelCost = getTravelFuelCost(distance, speed);
        requireTravelFuel(ship, fuelCost);
        const travelMinutes = Math.max(1, Math.ceil(distance / Math.max(1, Number(ship.speed_rating) || 10))) * (speed === "slow" ? 2 : 1);
        maxTravelMinutes = Math.max(maxTravelMinutes, travelMinutes);

        await connection.execute(
          `INSERT INTO fleet_movements
            (player_id, fleet_id, ship_id, destination_x, destination_y,
             destination_name, destination_planet_id, distance, estimated_arrival, started_game_at, fuel_total, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, TIMESTAMPADD(MINUTE, ?, ?), ?, ?, 'moving')`,
          [
            req.user.sub,
            fleetId || null,
            ship.id,
            destination.destX,
            destination.destY,
            destination.destName,
            destinationPlanetId,
            Math.ceil(distance),
            travelMinutes,
            clockRows[0].game_time_at,
            clockRows[0].game_time_at,
            fuelCost,
          ],
        );
        await connection.execute(
          `UPDATE ships
           SET status = 'moving', destination_x = ?, destination_y = ?, destination_name = ?
           WHERE id = ? AND player_id = ?`,
          [destination.destX, destination.destY, destination.destName, ship.id, req.user.sub],
        );
        await stopMiningOnTravel(connection, req.user.sub, ship.id);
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

  return res.status(503).json({ error: "Player contacts are unavailable until alliances or groups are implemented." });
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
      await awardExperience(connection, req.user.sub, "pvpEngagement");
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
