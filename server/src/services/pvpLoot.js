import { randomUUID } from "crypto";
import { holdRowIsIntact } from "./inventorySecurity.js";

const DROP_LIFETIME_HOURS = 24;

// Called when a ship is destroyed in PvP: its hold ore and lootable equipment
// become drops that only the killing account may claim.
export async function dropShipCargo(connection, ship, killerPlayerId) {
  if (!ship?.id || !ship.player_id || !killerPlayerId || killerPlayerId === ship.player_id) return 0;
  let created = 0;
  const expires = `DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${DROP_LIFETIME_HOURS} HOUR)`;

  const [holds] = await connection.execute(
    "SELECT ship_id, player_id, resource, amount, seal FROM ship_inventory WHERE ship_id = ? AND player_id = ? FOR UPDATE",
    [ship.id, ship.player_id],
  );
  for (const row of holds) {
    if (!holdRowIsIntact(row) || Number(row.amount) <= 0) continue;
    await connection.execute(
      `INSERT INTO pvp_drops (id, victim_player_id, looter_player_id, kind, resource, amount, expires_at)
       VALUES (?, ?, ?, 'ore', ?, ?, ${expires})`,
      [randomUUID(), ship.player_id, killerPlayerId, row.resource, row.amount],
    );
    created += 1;
  }
  await connection.execute("DELETE FROM ship_inventory WHERE ship_id = ? AND player_id = ?", [ship.id, ship.player_id]);

  const [items] = await connection.execute(
    `SELECT i.id, i.item_key FROM player_items i
     JOIN item_definitions d ON d.item_key = i.item_key
     WHERE i.player_id = ? AND i.equipped_ship_id = ? AND d.lootable = TRUE FOR UPDATE`,
    [ship.player_id, ship.id],
  );
  for (const item of items) {
    await connection.execute(
      `INSERT INTO pvp_drops (id, victim_player_id, looter_player_id, kind, item_key, amount, expires_at)
       VALUES (?, ?, ?, 'item', ?, 1, ${expires})`,
      [randomUUID(), ship.player_id, killerPlayerId, item.item_key],
    );
    await connection.execute("DELETE FROM player_items WHERE id = ? AND player_id = ?", [item.id, ship.player_id]);
    created += 1;
  }
  return created;
}

export async function claimDrop(connection, dropId, looterPlayerId) {
  const [drops] = await connection.execute(
    `SELECT id, kind, resource, amount, item_key FROM pvp_drops
     WHERE id = ? AND looter_player_id = ? AND looted_at IS NULL AND expires_at > UTC_TIMESTAMP()
     FOR UPDATE`,
    [dropId, looterPlayerId],
  );
  const drop = drops[0];
  if (!drop) return null;
  if (drop.kind === "ore") {
    await connection.execute(
      `INSERT INTO player_resources (player_id, resource, amount) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE amount = amount + VALUES(amount)`,
      [looterPlayerId, drop.resource, drop.amount],
    );
  } else {
    await connection.execute(
      "INSERT INTO player_items (id, player_id, item_key) VALUES (?, ?, ?)",
      [randomUUID(), looterPlayerId, drop.item_key],
    );
  }
  await connection.execute("UPDATE pvp_drops SET looted_at = UTC_TIMESTAMP() WHERE id = ?", [drop.id]);
  return drop;
}
