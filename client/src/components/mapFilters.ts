import type { Galaxy, GalaxyType, PlanetSecurityTier } from "./galaxyData";
import type { MiningLocation } from "../api/client";

export interface MiningSnapshot {
  key: string;
  token: string;
  location: MiningLocation;
  sampledAt: number;
}

export function currentMiningSnapshot(snapshot: MiningSnapshot | null, key: string, token: string | null, visible: boolean) {
  return visible && token && snapshot?.token === token && snapshot.key === key ? snapshot : null;
}

export interface SystemSurvey {
  type: GalaxyType | null;
  planets: Array<{
    name: string;
    resource: string;
    type: GalaxyType | "unknown";
    securityTier: PlanetSecurityTier | "unknown";
  }>;
}

export function unexploredMapGalaxies(galaxies: Galaxy[], discoveredIds: ReadonlySet<number>): Galaxy[] {
  return galaxies.filter((galaxy) => !galaxy.controlled && !discoveredIds.has(galaxy.id));
}

export function filterMapGalaxies(
  galaxies: Galaxy[],
  discoveredIds: ReadonlySet<number>,
  surveys: ReadonlyMap<number, SystemSurvey>,
  showExplored: boolean,
  galaxyType: GalaxyType | "all",
  ore: string,
  planetType: GalaxyType | "all",
  security: PlanetSecurityTier | "all",
  search: string,
): Galaxy[] {
  const query = search.trim().toLocaleLowerCase();
  return galaxies.filter((galaxy) => {
    const known = galaxy.controlled || discoveredIds.has(galaxy.id);
    if (!known || !showExplored || (query && !galaxy.name.toLocaleLowerCase().includes(query))) return false;
    const survey = surveys.get(galaxy.id);
    if (galaxyType !== "all" && survey?.type !== galaxyType) return false;
    if (ore === "all" && planetType === "all" && security === "all") return true;
    return Boolean(survey && filterMapPlanets(survey.planets, ore, planetType, security, "").length);
  });
}

export function filterMapPlanets<T extends {
  name: string;
  resource: string;
  type: GalaxyType | "unknown";
  securityTier: PlanetSecurityTier | "unknown";
}>(
  planets: T[],
  ore: string,
  planetType: GalaxyType | "all",
  security: PlanetSecurityTier | "all",
  search: string,
): T[] {
  const query = search.trim().toLocaleLowerCase();
  return planets.filter((planet) =>
    (ore === "all" || planet.resource === ore)
    && (planetType === "all" || planet.type === planetType)
    && (security === "all" || planet.securityTier === security)
    && (!query || planet.name.toLocaleLowerCase().includes(query)));
}

export function filterMiningRocks<T extends { resource: string }>(rocks: T[], ore: string): T[] {
  return ore === "all" ? rocks : rocks.filter((rock) => rock.resource === ore);
}
