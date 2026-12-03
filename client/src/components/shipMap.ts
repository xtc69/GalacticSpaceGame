import type { Ship, ShipMovement } from "../api/client";
import { DEFAULT_MAP_VIEWPORT, GALAXY_MAP_HALF_EXTENT, centerMapOn, type MapViewport } from "./mapViewport.ts";

interface Point { x: number; y: number }
interface NumberedPoint extends Point { id: number }

export function getShipViewTransition(previous: Ship | undefined, current: Ship | undefined) {
  if (!previous || !current || previous.id !== current.id) return null;
  if (previous.status === "moving" && ["docked", "idle"].includes(current.status)
    && previous.movement
    && current.locationGalaxyId === previous.movement.destinationGalaxyId
    && current.locationPlanetNumber === previous.movement.destinationPlanetNumber) {
    return "arrival";
  }
  if (["docked", "idle"].includes(previous.status) && current.status === "moving") return "departure";
  return null;
}

export function getShipMapRoute(
  ship: Ship,
  systemId: number | null,
  systems: readonly NumberedPoint[],
  planets: readonly NumberedPoint[],
): { from: Point; to: Point; movement: ShipMovement | null } | null {
  const originSystem = ship.locationGalaxyId;
  const originPlanet = ship.locationPlanetNumber;
  if (originSystem == null || originPlanet == null) return null;
  const moving = ship.status === "moving";
  if (moving && !ship.movement) return null;
  if (!moving && !["docked", "idle"].includes(ship.status)) return null;
  const movement = moving ? ship.movement ?? null : null;

  if (systemId !== null) {
    if (originSystem !== systemId || (movement && movement.destinationGalaxyId !== systemId)) return null;
    const from = planets.find((planet) => planet.id === originPlanet);
    const to = movement ? planets.find((planet) => planet.id === movement.destinationPlanetNumber) : from;
    return from && to ? { from, to, movement } : null;
  }
  const from = systems.find((system) => system.id === originSystem);
  const to = movement ? systems.find((system) => system.id === movement.destinationGalaxyId) : from;
  return from && to ? { from, to, movement } : null;
}

export function getShipProgress(movement: ShipMovement, now: number): number {
  if (movement.durationGameSeconds <= 0) return 0;
  const elapsed = movement.elapsedGameSeconds
    + Math.max(0, now - movement.sampledAt) / 1000 * movement.timeMultiplier;
  return Math.max(0, Math.min(0.99, elapsed / movement.durationGameSeconds));
}

export function getGalaxyIndexViewport(
  ship: Ship | undefined,
  systems: readonly NumberedPoint[],
  fallback: Point | undefined,
  now: number,
): MapViewport {
  const route = ship && getShipMapRoute(ship, null, systems, []);
  const progress = route?.movement ? getShipProgress(route.movement, now) : 0;
  const position = route
    ? { x: route.from.x + (route.to.x - route.from.x) * progress, y: route.from.y + (route.to.y - route.from.y) * progress }
    : fallback;
  return position
    ? centerMapOn(DEFAULT_MAP_VIEWPORT, position.x, position.y, 3, GALAXY_MAP_HALF_EXTENT)
    : DEFAULT_MAP_VIEWPORT;
}

export function getTravelRemainingSeconds(movement: ShipMovement, now: number): number {
  const elapsed = movement.elapsedGameSeconds
    + Math.max(0, now - movement.sampledAt) / 1000 * movement.timeMultiplier;
  return Math.ceil(Math.max(0, movement.durationGameSeconds - elapsed) / movement.timeMultiplier);
}

export function formatTravelRemaining(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}
