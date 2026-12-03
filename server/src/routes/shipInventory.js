import express from "express";
import rateLimit from "express-rate-limit";
import { authMiddleware } from "../auth.js";
import { executeQuery, withTransaction } from "../db.js";
import {
  accountHash,
  describeChannel,
  handshakeNonce,
  holdRowIsIntact,
  requireSecureChannel,
  sealShipHold,
  tlsRequired,
} from "../services/inventorySecurity.js";
import { claimDrop } from "../services/pvpLoot.js";

const router = express.Router();
const MAX_TRANSFER = 1_000_000_000;

router.use(authMiddleware, rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "Too many inventory requests; try again shortly" },
}), requireSecureChannel);

function domainError(status, message) {
  return Object.assign(new Error(message), { status });
}

function fail(res, error, context) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(context, error);
  return res.status(500).json({ error: "Unable to process inventory request" });
}

function emitUpdate(req, playerId) {
  const io = req.app.get("io");
  if (!io) return;
  io.to(playerId).emit("fleet:update", { resources: ["ships", "mining"] });
  io.to(playerId).emit("player:update");
}

router.get("/handshake", (req, res) => {
  const channel = describeChannel(req);
  res.set("Cache-Control", "no-store");
  return res.json({
    ...channel,
    required: tlsRequired(),
    ok: channel.secure || !tlsRequired(),
    accountHash: accountHash(req.user.sub),
    nonce: handshakeNonce(),
    issuedAt: new Date().toISOString(),
  });
});

router.get("/ship-inventory", async (req, res) => {
  try {
    const ships = await executeQuery(
      "SELECT id, name, cargo_capacity FROM ships WHERE player_id = ? ORDER BY built_at DESC",
      [req.user.sub],
    );
    const holds = await executeQuery(
      "SELECT ship_id, player_id, resource, amount, seal FROM ship_inventory WHERE player_id = ?",
      [req.user.sub],
    );
    const items = await executeQuery(
      `SELECT i.id, i.equipped_ship_id AS shipId, i.item_key AS itemKey, d.name, d.item_level AS itemLevel
       FROM player_items i JOIN item_definitions d ON d.item_key = i.item_key
       WHERE i.player_id = ? AND i.equipped_ship_id IS NOT NULL`,
      [req.user.sub],
    );
    return res.json({
      ships: ships.map((ship) => {
        const rows = holds.filter((row) => row.ship_id === ship.id);
        const intact = rows.filter(holdRowIsIntact);
        return {
          shipId: ship.id,
          name: ship.name,
          capacity: Number(ship.cargo_capacity),
          used: intact.reduce((total, row) => total + Number(row.amount), 0),
          tampered: rows.length - intact.length,
          ore: intact.map((row) => ({ resource: row.resource, amount: Number(row.amount) })),
          items: items.filter((item) => item.shipId === ship.id).map(({ shipId: _shipId, ...item }) => item),
        };
      }),
    });
  } catch (error) {
    return fail(res, error, "Failed to load ship inventories:");
  }
});

function parseTransfer(body) {
  const resource = typeof body?.resource === "string" ? body.resource.trim() : "";
  const amount = body?.amount;
  if (!resource || resource.length > 100) throw domainError(400, "A valid resource is required");
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_TRANSFER) {
    throw domainError(400, "amount must be a positive whole number");
  }
  return { resource, amount };
}

async function adjustHold(connection, ship, resource, delta) {
  const [rows] = await connection.execute(
    "SELECT ship_id, player_id, resource, amount, seal FROM ship_inventory WHERE ship_id = ? AND player_id = ? AND resource = ? FOR UPDATE",
    [ship.id, ship.player_id, resource],
  );
  if (rows[0] && !holdRowIsIntact(rows[0])) throw domainError(409, "Ship inventory failed its integrity check");
  const next = Number(rows[0]?.amount ?? 0) + delta;
  if (next < 0) throw domainError(409, `Not enough ${resource} in the ship hold`);
  if (next === 0) {
    await connection.execute(
      "DELETE FROM ship_inventory WHERE ship_id = ? AND player_id = ? AND resource = ?",
      [ship.id, ship.player_id, resource],
    );
    return;
  }
  await connection.execute(
    `INSERT INTO ship_inventory (ship_id, player_id, resource, amount, seal) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE amount = VALUES(amount), seal = VALUES(seal)`,
    [ship.id, ship.player_id, resource, next, sealShipHold(ship.player_id, ship.id, resource, next)],
  );
}

function transferRoute(direction) {
  return async (req, res) => {
    try {
      const { resource, amount } = parseTransfer(req.body);
      await withTransaction(async (connection) => {
        const [ships] = await connection.execute(
          "SELECT id, player_id, status, cargo_capacity FROM ships WHERE id = ? AND player_id = ? FOR UPDATE",
          [req.params.shipId, req.user.sub],
        );
        const ship = ships[0];
        if (!ship) throw domainError(404, "Ship not found");
        if (!["docked", "idle"].includes(ship.status)) {
          throw domainError(409, "The ship must be docked or idle to transfer ore");
        }
        if (direction === "load") {
          const [holds] = await connection.execute(
            "SELECT ship_id, player_id, resource, amount, seal FROM ship_inventory WHERE ship_id = ? AND player_id = ? FOR UPDATE",
            [ship.id, ship.player_id],
          );
          if (!holds.every(holdRowIsIntact)) throw domainError(409, "Ship inventory failed its integrity check");
          const used = holds.reduce((total, row) => total + Number(row.amount), 0);
          if (used + amount > Number(ship.cargo_capacity)) throw domainError(409, "Not enough cargo capacity in this ship");
          const [result] = await connection.execute(
            "UPDATE player_resources SET amount = amount - ? WHERE player_id = ? AND resource = ? AND amount >= ?",
            [amount, req.user.sub, resource, amount],
          );
          if (result.affectedRows !== 1) throw domainError(409, `Not enough ${resource} in your inventory`);
          await adjustHold(connection, ship, resource, amount);
        } else {
          await adjustHold(connection, ship, resource, -amount);
          await connection.execute(
            `INSERT INTO player_resources (player_id, resource, amount) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE amount = amount + VALUES(amount)`,
            [req.user.sub, resource, amount],
          );
        }
      });
      emitUpdate(req, req.user.sub);
      return res.json({ success: true });
    } catch (error) {
      return fail(res, error, "Failed to transfer ship cargo:");
    }
  };
}

router.post("/ship/:shipId/inventory/load", transferRoute("load"));
router.post("/ship/:shipId/inventory/unload", transferRoute("unload"));

router.get("/drops", async (req, res) => {
  try {
    const drops = await executeQuery(
      `SELECT d.id, d.kind, d.resource, d.amount, d.item_key AS itemKey,
              COALESCE(def.name, d.resource) AS name, d.expires_at AS expiresAt
       FROM pvp_drops d LEFT JOIN item_definitions def ON def.item_key = d.item_key
       WHERE d.looter_player_id = ? AND d.looted_at IS NULL AND d.expires_at > UTC_TIMESTAMP()
       ORDER BY d.created_at DESC LIMIT 100`,
      [req.user.sub],
    );
    return res.json({ drops });
  } catch (error) {
    return fail(res, error, "Failed to load PvP drops:");
  }
});

router.post("/drops/:dropId/loot", async (req, res) => {
  try {
    const drop = await withTransaction((connection) => claimDrop(connection, req.params.dropId, req.user.sub));
    if (!drop) return res.status(404).json({ error: "Drop not found, expired, or not yours to loot" });
    emitUpdate(req, req.user.sub);
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "Failed to loot PvP drop:");
  }
});

export default router;
