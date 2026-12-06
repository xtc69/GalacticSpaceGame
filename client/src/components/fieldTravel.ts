// Real-world scale for mining fields. Server distances are stored in thousands of km from the planet.
export const FIELD_KM_PER_UNIT = 1000;
export const FIELD_MAX_KM = 90 * FIELD_KM_PER_UNIT;
// Real cruise speed per point of ship speed rating; the server's time multiplier is the arcade speed-up.
export const SHIP_KM_PER_SECOND_PER_RATING = 10;
const FIELD_RADIUS_PERCENT = 46;

export interface FieldPoint { x: number; y: number }

function hash01(a: number, b: number) {
  let h = Math.imul(a ^ b, 2654435761);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

export function rockFieldPoint(rockId: number, distanceKm: number, seed: number): FieldPoint {
  const angle = hash01(rockId + 1, seed) * Math.PI * 2;
  return { x: Math.cos(angle) * distanceKm, y: Math.sin(angle) * distanceKm };
}

// Unidentified rock signatures drawn before a scan; the field layout uses the same scale as scanned rocks.
export function unscannedRockPoints(seed: number, count = 16): FieldPoint[] {
  return Array.from({ length: count }, (_, index) => {
    const distanceKm = (0.12 + hash01(index + 101, seed) * 0.88) * FIELD_MAX_KM;
    return rockFieldPoint(-(index + 1), distanceKm, seed);
  });
}

export function fieldPercent(point: FieldPoint) {
  const scale = FIELD_RADIUS_PERCENT / FIELD_MAX_KM;
  return { left: `${50 + point.x * scale}%`, top: `${50 + point.y * scale}%` };
}

export function fieldDistanceKm(from: FieldPoint, to: FieldPoint) {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

export function shipSpeedKmPerSecond(speedRating: number | undefined, timeMultiplier: number) {
  return Math.max(1, speedRating ?? 10) * SHIP_KM_PER_SECOND_PER_RATING * Math.max(1, timeMultiplier);
}

export function fieldTravelSeconds(km: number, speedRating: number | undefined, timeMultiplier: number) {
  return km / shipSpeedKmPerSecond(speedRating, timeMultiplier);
}

export function lerpPoint(from: FieldPoint, to: FieldPoint, progress: number): FieldPoint {
  const t = Math.min(1, Math.max(0, progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

export function formatKm(km: number) {
  return `${Math.round(km).toLocaleString()} km`;
}

export function formatDuration(seconds: number) {
  const total = Math.max(0, Math.ceil(seconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  return `${minutes}m ${String(total % 60).padStart(2, "0")}s`;
}
