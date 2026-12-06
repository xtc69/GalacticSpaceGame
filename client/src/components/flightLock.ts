import type { Ship, ShipMovement } from "../api/client";
import { getShipProgress } from "./shipMap";

// Maximum drift (fraction of the route) tolerated before the client accepts a fresh server sample.
const MAX_DRIFT = 0.05;

// Planned feature: a mid-flight interception (trapping a ship in transit) must bypass the
// flight lock below and force a resync from the server. Wire it in here when implemented.
export const MID_FLIGHT_INTERCEPTION_IMPLEMENTED = false;

function sameFlight(prev: ShipMovement, next: ShipMovement): boolean {
  return prev.id === next.id
    && prev.destinationGalaxyId === next.destinationGalaxyId
    && prev.durationGameSeconds === next.durationGameSeconds
    && prev.timeMultiplier === next.timeMultiplier;
}

/**
 * Server data is paused while a ship animates: when a refreshed fleet still reports the same
 * flight, keep the client's existing movement sample so the marker is not re-anchored (no jumps).
 * New, finished, changed-speed or badly drifted flights take the server data.
 */
export function applyFlightLock(prev: readonly Ship[], next: readonly Ship[], now = performance.now()): Ship[] {
  const previous = new Map(prev.map((ship) => [ship.id, ship]));
  return next.map((ship) => {
    const old = previous.get(ship.id);
    if (!old || old.status !== "moving" || ship.status !== "moving" || !old.movement || !ship.movement) return ship;
    if (!sameFlight(old.movement, ship.movement)) return ship;
    const drift = Math.abs(getShipProgress(old.movement, now) - getShipProgress(ship.movement, now));
    return drift > MAX_DRIFT ? ship : { ...ship, movement: old.movement };
  });
}
