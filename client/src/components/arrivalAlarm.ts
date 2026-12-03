import type { Ship } from "../api/client";
import { getTravelRemainingSeconds } from "./shipMap.ts";

export interface ArrivalAlarm {
  movementId: number;
  shipId: string;
  shipName: string;
  destinationName: string;
  destinationGalaxyId: number;
  destinationPlanetNumber: number;
  advanceSeconds: number;
  state: "armed" | "ringing" | "cancelled";
}

export function shipHasArrived(alarm: ArrivalAlarm, ship: Ship | undefined): boolean {
  return Boolean(ship && ship.status !== "moving"
    && ship.locationGalaxyId === alarm.destinationGalaxyId
    && ship.locationPlanetNumber === alarm.destinationPlanetNumber);
}

export function updateArrivalAlarm(alarm: ArrivalAlarm, ship: Ship | undefined, now: number): ArrivalAlarm {
  if (alarm.state !== "armed") return alarm;
  if (!ship) return { ...alarm, state: "cancelled" };
  if (ship.status === "moving") {
    if (!ship.movement || !Number.isInteger(ship.movement.id)) return alarm;
    if (ship.movement.id !== alarm.movementId) return { ...alarm, state: "cancelled" };
    if (alarm.advanceSeconds > 0 && getTravelRemainingSeconds(ship.movement, now) <= alarm.advanceSeconds) {
      return { ...alarm, state: "ringing" };
    }
    return alarm;
  }
  return { ...alarm, state: shipHasArrived(alarm, ship) ? "ringing" : "cancelled" };
}
