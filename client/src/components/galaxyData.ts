export type GalaxyType = "mining" | "forge" | "archive" | "frontier" | "trade";
export type GalaxySeason = "Spring" | "Summer" | "Autumn" | "Winter";

export interface GalaxyTypeDetails {
  label: string;
  description: string;
  icon: string;
}

export const GALAXY_TYPE_DETAILS: Record<GalaxyType, GalaxyTypeDetails> = {
  mining: { label: "Mining", description: "Ore-rich systems with active extraction zones.", icon: "⛏" },
  forge: { label: "Forge", description: "Industrial systems built around shipyards and heavy fabrication.", icon: "⚒" },
  archive: { label: "Archive", description: "Research systems with rare data and scientific outposts.", icon: "⌘" },
  frontier: { label: "Frontier", description: "Unsettled systems at the edge of explored space.", icon: "✦" },
  trade: { label: "Trade", description: "Commercial systems connecting routes, markets, and colonies.", icon: "⇄" },
};

export interface Galaxy {
  id: number;
  name: string;
  x: number;
  y: number;
  distanceLy: number;
  type: GalaxyType;
  season: GalaxySeason;
  weather: string;
  controlled: boolean;
  systemLevel: number;
  zoneLevel: number;
}

export type PlanetSecurityTier = "safe" | "medium" | "hardcore";
export type PlanetResourceRarity = "common" | "uncommon" | "rare" | "very rare" | "unknown";

export interface PlanetMineral {
  name: string;
  rarity: PlanetResourceRarity;
}

export const PLANET_TYPES: GalaxyType[] = ["mining", "forge", "archive", "frontier", "trade"];
const SYSTEM_TYPES: GalaxyType[] = ["mining", "forge", "archive", "frontier"];

export const GALAXY_COUNT = 4800;
const ORIGINAL_GALAXY_COUNT = 1200;
const GALAXY_NAME_PREFIXES = [
  "Aster", "Vesper", "Nacre", "Orion", "Cinder", "Lumen",
  "Sable", "Thal", "Umbral", "Cael", "Morrow", "Eidolon",
];
const GALAXY_NAME_SUFFIXES = [
  "Reach", "Veil", "Drift", "Crown", "Expanse", "Haven",
  "Spiral", "March", "Basin", "Rift", "Halo", "Frontier",
];
const SEASONAL_WEATHER: Record<GalaxySeason, readonly string[]> = {
  Spring: ["ion rain", "solar winds", "nebula mist", "meteor showers"],
  Summer: ["solar flares", "radiation storms", "clear skies", "plasma currents"],
  Autumn: ["magnetic squalls", "dust fronts", "asteroid drift", "ion turbulence"],
  Winter: ["ice-dust clouds", "deep-space freeze", "comet showers", "static auroras"],
};

function getGalaxyPosition(galaxyId: number): GalaxyPosition {
  const territory = ((galaxyId - 1) * 37 + 613) % ORIGINAL_GALAXY_COUNT;
  let column = territory % 40;
  let row = Math.floor(territory / 40);
  if (galaxyId > ORIGINAL_GALAXY_COUNT) {
    const index = galaxyId - ORIGINAL_GALAXY_COUNT - 1;
    if (index < 1200) {
      column = index % 80 - 20;
      row = Math.floor(index / 80) - 15;
    } else if (index < 2400) {
      const middle = index - 1200;
      const side = middle % 40;
      column = side < 20 ? side - 20 : side + 20;
      row = Math.floor(middle / 40);
    } else {
      const bottom = index - 2400;
      column = bottom % 80 - 20;
      row = Math.floor(bottom / 80) + 30;
    }
  }
  const firstSeed = Math.imul(galaxyId ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
  const secondSeed = Math.imul(firstSeed ^ 0x6d2b79f5, 0x45d9f3b) >>> 0;
  return {
    x: 3 + (column + 0.12 + 0.76 * firstSeed / 0x1_0000_0000) * 94 / 40,
    y: 3 + (row + 0.12 + 0.76 * secondSeed / 0x1_0000_0000) * 94 / 30,
  };
}

interface GalaxyPosition {
  x: number;
  y: number;
}

export function getGalaxyChartPosition(galaxyId: number): GalaxyPosition {
  if (!Number.isInteger(galaxyId) || galaxyId < 1 || galaxyId > GALAXY_COUNT) {
    throw new RangeError("Chart position requires a valid galaxy ID.");
  }
  return getGalaxyPosition(galaxyId);
}

const GALAXY_POSITIONS = Array.from(
  { length: GALAXY_COUNT },
  (_, index) => getGalaxyPosition(index + 1),
);

export function getGalaxySeason(date: Date): GalaxySeason {
  const month = date.getMonth();
  if (month <= 1 || month === 11) return "Winter";
  if (month <= 4) return "Spring";
  if (month <= 7) return "Summer";
  return "Autumn";
}

export function getNextGalaxySeasonStart(date: Date): Date {
  const month = date.getMonth();
  const year = date.getFullYear();
  if (month < 2) return new Date(year, 2, 1);
  if (month < 5) return new Date(year, 5, 1);
  if (month < 8) return new Date(year, 8, 1);
  if (month < 11) return new Date(year, 11, 1);
  return new Date(year + 1, 2, 1);
}

export function getGalaxyWeather(galaxyId: number, season: GalaxySeason): string {
  const weather = SEASONAL_WEATHER[season];
  const seed = Math.imul(galaxyId ^ (season.length * 0x45d9f3b), 0x45d9f3b) >>> 0;
  return weather[seed % weather.length] ?? "clear skies";
}

export type WeatherColor = "clear" | "storm" | "rain" | "dust" | "cold" | "solar" | "mist";

const WEATHER_COLORS: Record<string, WeatherColor> = {
  "clear skies": "clear",
  "ion rain": "rain",
  "acid rain": "rain",
  "solar winds": "solar",
  "solar flares": "solar",
  "plasma currents": "solar",
  "nebula mist": "mist",
  "static auroras": "mist",
  "meteor showers": "dust",
  "dust fronts": "dust",
  "asteroid drift": "dust",
  "ashfall": "dust",
  "radiation storms": "storm",
  "magnetic squalls": "storm",
  "ion turbulence": "storm",
  "electromagnetic storms": "storm",
  "cyclone bands": "storm",
  "ice-dust clouds": "cold",
  "deep-space freeze": "cold",
  "comet showers": "cold",
  "blizzards": "cold",
};

export function getWeatherColor(weather: string): WeatherColor {
  const color = WEATHER_COLORS[weather.toLowerCase()];
  if (!color) throw new RangeError(`Unrecognized weather: ${weather}`);
  return color;
}

export function systemHasMineral(galaxyId: number, mineral: string): boolean {
  return Array.from({ length: 10 }, (_, index) => {
    const planetNumber = index + 1;
    const level = (((galaxyId - 1) * 10 + index) % 5) + 1;
    return getPlanetMineral(galaxyId, planetNumber, level, getPlanetSecurityTier(galaxyId, planetNumber)).name;
  }).some((name) => name === mineral);
}

export function getSystemLevel(galaxyId: number): number {
  if (!Number.isInteger(galaxyId) || galaxyId < 1) {
    throw new RangeError("System level requires a positive integer galaxy ID.");
  }
  const seed = Math.imul(galaxyId, 0x45d9f3b) >>> 0;
  const secondSeed = Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
  return ((secondSeed >>> 3) % 5) + 1;
}

export function getLandingPlanetIndex(galaxyId: number, planetCount: number): number {
  if (!Number.isInteger(planetCount) || planetCount < 1) {
    throw new RangeError("Landing planet count must be a positive integer.");
  }
  return (Math.imul(galaxyId ^ 0x9e3779b9, 0x45d9f3b) >>> 0) % planetCount;
}

export function getPlanetBuildingSlots(
  galaxyId: number,
  planetNumber: number,
): { capacity: number } {
  if (!Number.isInteger(galaxyId) || galaxyId < 1 || !Number.isInteger(planetNumber) || planetNumber < 1) {
    throw new RangeError("Planet building slots require positive integer coordinates.");
  }
  const planetIndex = planetNumber - 1;
  const planetSeed = (Math.imul(galaxyId, 31) + planetIndex * 17) >>> 0;
  const slotSeed = Math.imul(planetSeed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
  const capacity = 1 + (slotSeed % 25);
  return { capacity };
}

export function getPlanetSecurityTier(galaxyId: number, planetNumber: number): PlanetSecurityTier {
  if (
    !Number.isInteger(galaxyId) ||
    galaxyId < 1 ||
    !Number.isInteger(planetNumber) ||
    planetNumber < 1 ||
    planetNumber > 10
  ) {
    throw new RangeError("Planet security requires valid galaxy and planet coordinates.");
  }
  const worldIndex = (galaxyId - 1) * 10 + planetNumber - 1;
  return worldIndex % 7 === 0 ? "hardcore" : worldIndex % 3 === 0 ? "medium" : "safe";
}

function getPlanetResourceHash(galaxyId: number, planetNumber: number): number {
  const resourceSeed = (Math.imul(galaxyId, 31) + (planetNumber - 1) * 17) >>> 0;
  let resourceHash = (resourceSeed + 0x6d2b79f5) >>> 0;
  resourceHash = Math.imul(resourceHash ^ (resourceHash >>> 15), resourceHash | 1);
  resourceHash ^= resourceHash + Math.imul(resourceHash ^ (resourceHash >>> 7), resourceHash | 61);
  return (resourceHash ^ (resourceHash >>> 14)) >>> 0;
}

export function getPlanetMineral(
  galaxyId: number,
  planetNumber: number,
  level: number,
  securityTier: PlanetSecurityTier,
): PlanetMineral {
  if (
    !Number.isInteger(galaxyId) ||
    galaxyId < 1 ||
    !Number.isInteger(planetNumber) ||
    planetNumber < 1 ||
    planetNumber > 10 ||
    !Number.isInteger(level) ||
    level < 1 ||
    level > 5
  ) {
    throw new RangeError("Planet minerals require valid coordinates and a level from 1 to 5.");
  }
  const roll = getPlanetResourceHash(galaxyId, planetNumber) % 100;
  const securityBonus = securityTier === "hardcore" ? 14 : securityTier === "medium" ? 7 : 0;
  const levelBonus = (level - 1) * 2;
  const darkMatterThreshold = 2 + Math.floor(securityBonus / 2) + levelBonus;
  const crystalThreshold = darkMatterThreshold + 12 + securityBonus + levelBonus;
  const heliumThreshold = crystalThreshold + 30;

  if (roll < darkMatterThreshold) return { name: "Dark matter", rarity: "very rare" };
  if (roll < crystalThreshold) return { name: "Crystals", rarity: "rare" };
  if (roll < heliumThreshold) return { name: "Helium-3", rarity: "uncommon" };
  return { name: "Titanium", rarity: "common" };
}

export function getPlanetOreReserve(galaxyId: number, planetNumber: number): number {
  if (
    !Number.isInteger(galaxyId) ||
    galaxyId < 1 ||
    !Number.isInteger(planetNumber) ||
    planetNumber < 1 ||
    planetNumber > 10
  ) {
    throw new RangeError("Planet ore reserves require valid galaxy and planet coordinates.");
  }
  return 25_000 + (getPlanetResourceHash(galaxyId, planetNumber) % 975_000);
}

export function createGalaxies(
  homeGalaxyId: number | null,
  date = new Date(),
  includeAllSystems = false,
  discoveredGalaxyIds: readonly number[] = [],
): Galaxy[] {
  const season = getGalaxySeason(date);
  const visibleIds = includeAllSystems
    ? Array.from({ length: GALAXY_COUNT }, (_, index) => index + 1)
    : Array.from(new Set([
      ...discoveredGalaxyIds.filter((id) => Number.isInteger(id) && id > 0 && id <= GALAXY_COUNT),
      ...(homeGalaxyId ? [homeGalaxyId] : []),
    ])).sort((first, second) => first - second);

  return visibleIds.map((id) => {
    const seed = Math.imul(id, 0x45d9f3b) >>> 0;
    const secondSeed = Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
    const position = GALAXY_POSITIONS[id - 1];
    if (!position) throw new Error(`Missing seeded map position for galaxy ${id}.`);
    let nearestDistanceSquared = Number.POSITIVE_INFINITY;
    for (const otherId of visibleIds) {
      if (otherId === id) continue;
      const other = GALAXY_POSITIONS[otherId - 1];
      if (!other) throw new Error(`Missing seeded map position for galaxy ${otherId}.`);
      const dx = position.x - other.x;
      const dy = position.y - other.y;
      nearestDistanceSquared = Math.min(nearestDistanceSquared, dx * dx + dy * dy);
    }
    const distanceLy = Math.sqrt(nearestDistanceSquared);
    return {
      id,
      name: `${GALAXY_NAME_PREFIXES[seed % GALAXY_NAME_PREFIXES.length]} ${GALAXY_NAME_SUFFIXES[((seed >>> 8) ^ seed) % GALAXY_NAME_SUFFIXES.length]} ${String(id).padStart(4, "0")}`,
      x: position.x,
      y: position.y,
      distanceLy,
      type: SYSTEM_TYPES[seed % SYSTEM_TYPES.length],
      season,
      weather: getGalaxyWeather(id, season),
      controlled: id === homeGalaxyId,
      systemLevel: getSystemLevel(id),
      zoneLevel: (secondSeed % 5) + 1,
    };
  });
}
