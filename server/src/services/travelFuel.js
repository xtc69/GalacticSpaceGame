export function getTravelFuelCost(distance, mode) {
  if (!Number.isFinite(distance) || distance < 0 || !["warp", "slow"].includes(mode)) {
    throw new RangeError("Invalid travel distance or speed");
  }
  return Math.ceil(distance * (mode === "slow" ? 0.5 : 1));
}

export function getConsumedFuel(total, elapsed, duration) {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isFinite(elapsed)
      || !Number.isFinite(duration) || duration <= 0) {
    throw new RangeError("Invalid travel fuel progress");
  }
  return Math.floor(total * Math.min(1, Math.max(0, elapsed / duration)));
}

// Callers lock the game clock before updating active movements.
export async function consumeTravelFuel(connection, gameTime, movementId = null) {
  const [movements] = await connection.execute(
    `SELECT m.id, m.ship_id, m.fuel_total, m.fuel_consumed,
            TIMESTAMPDIFF(MICROSECOND, m.started_game_at, ?) AS elapsed,
            TIMESTAMPDIFF(MICROSECOND, m.started_game_at, m.estimated_arrival) AS duration
     FROM fleet_movements m
     WHERE m.status = 'moving' AND m.ship_id IS NOT NULL AND m.fuel_total > 0
       AND (? IS NULL OR m.id = ?)
     FOR UPDATE`,
    [gameTime, movementId, movementId],
  );
  for (const movement of movements) {
    const total = Number(movement.fuel_total);
    if (total === 0) continue;
    const consumed = getConsumedFuel(total, Number(movement.elapsed), Number(movement.duration));
    const difference = consumed - Number(movement.fuel_consumed);
    if (difference < 0) throw new Error("Travel fuel progress moved backwards");
    if (difference === 0) continue;
    const [ship] = await connection.execute(
      "UPDATE ships SET fuel = fuel - ? WHERE id = ? AND fuel >= ?",
      [difference, movement.ship_id, difference],
    );
    if (ship.affectedRows !== 1) throw new Error("Ship does not have its reserved travel fuel");
    await connection.execute("UPDATE fleet_movements SET fuel_consumed = ? WHERE id = ?", [consumed, movement.id]);
  }
}
