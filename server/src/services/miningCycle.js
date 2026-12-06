export const BASE_MINING_CYCLE_SECONDS = 10;
const MIN_MINING_CYCLE_SECONDS = 2;
const SECONDS_SAVED_PER_LASER_LEVEL = 0.8;
const RESOURCE_BASE_CYCLE_SECONDS = { Titanium: 45 };

export function baseCycleSeconds(resource) {
  return RESOURCE_BASE_CYCLE_SECONDS[resource] ?? BASE_MINING_CYCLE_SECONDS;
}

// Laser speed comes from the ship design's weapon level; buffMultiplier is the hook for future ship buffs (below 1 is faster).
export function miningCycleSeconds({ weaponLevel = 1, buffMultiplier = 1, resource } = {}) {
  const level = Math.min(10, Math.max(1, Math.floor(Number(weaponLevel)) || 1));
  const base = baseCycleSeconds(resource) * (1 - (level - 1) * SECONDS_SAVED_PER_LASER_LEVEL / BASE_MINING_CYCLE_SECONDS);
  const buffed = base * (Number.isFinite(buffMultiplier) && buffMultiplier > 0 ? buffMultiplier : 1);
  return Math.max(MIN_MINING_CYCLE_SECONDS, Math.round(buffed * 1000) / 1000);
}

export function miningCycleMicroseconds(options) {
  return Math.round(miningCycleSeconds(options) * 1_000_000);
}
