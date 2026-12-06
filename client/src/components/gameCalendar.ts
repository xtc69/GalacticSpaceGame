export type GameSeason = "Spring" | "Summer" | "Fall" | "Winter";

const GAME_DAY_MS = 15 * 60 * 1000;
const DAYS_PER_SEASON = 30;
const SEASONS: readonly GameSeason[] = ["Spring", "Summer", "Fall", "Winter"];

export function getGameDay(gameElapsedMs: number): number {
  return Math.floor(gameElapsedMs / GAME_DAY_MS) + 1;
}

export function getGameSeason(gameElapsedMs: number): GameSeason {
  return SEASONS[Math.floor((getGameDay(gameElapsedMs) - 1) / DAYS_PER_SEASON) % SEASONS.length];
}
