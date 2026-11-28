export type GalaxyType = "mining" | "forge" | "archive" | "frontier";

export interface Galaxy {
  id: number;
  name: string;
  x: number;
  y: number;
  type: GalaxyType;
  controlled: boolean;
  zoneLevel: number;
}

export const PLANET_TYPES: GalaxyType[] = ["mining", "forge", "archive", "frontier"];

export const GALAXY_COUNT = 1200;
const VISIBLE_GALAXY_COUNT = 120;
const GALAXY_NAME_PREFIXES = [
  "Aster", "Vesper", "Nacre", "Orion", "Cinder", "Lumen",
  "Sable", "Thal", "Umbral", "Cael", "Morrow", "Eidolon",
];
const GALAXY_NAME_SUFFIXES = [
  "Reach", "Veil", "Drift", "Crown", "Expanse", "Haven",
  "Spiral", "March", "Basin", "Rift", "Halo", "Frontier",
];

export function createGalaxies(homeGalaxyId: number | null): Galaxy[] {
  const visibleIds = Array.from(
    { length: VISIBLE_GALAXY_COUNT },
    (_, index) => Math.floor(index * GALAXY_COUNT / VISIBLE_GALAXY_COUNT) + 1,
  );
  if (homeGalaxyId && !visibleIds.includes(homeGalaxyId)) {
    visibleIds[visibleIds.length - 1] = homeGalaxyId;
    visibleIds.sort((first, second) => first - second);
  }

  return visibleIds.map((id, index) => {
    const seed = Math.imul(id, 0x45d9f3b) >>> 0;
    const secondSeed = Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
    const column = index % 15;
    const row = Math.floor(index / 15);
    return {
      id,
      name: `${GALAXY_NAME_PREFIXES[seed % GALAXY_NAME_PREFIXES.length]} ${GALAXY_NAME_SUFFIXES[((seed >>> 8) ^ seed) % GALAXY_NAME_SUFFIXES.length]} ${String(id).padStart(4, "0")}`,
      x: 3.6 + column * 6.63 + (seed % 10000) / 10000 * 1.1,
      y: 13 + row * 10.5 + (secondSeed % 10000) / 10000 * 2.3,
      type: PLANET_TYPES[seed % PLANET_TYPES.length],
      controlled: id === homeGalaxyId,
      zoneLevel: (secondSeed % 5) + 1,
    };
  });
}
