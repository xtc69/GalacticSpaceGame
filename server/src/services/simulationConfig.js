import { getServerRuntime } from "./serverRuntime.js";
import { createGameClock } from "./gameClock.js";

function readPositiveNumber(name, fallback, { integer = false, minimum = 0 } = {}) {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") return fallback;

  const parsed = Number(value);
  if (
    !Number.isFinite(parsed) ||
    parsed <= minimum ||
    (integer && !Number.isInteger(parsed))
  ) {
    throw new Error(
      `${name} must be a ${integer ? "whole " : ""}number greater than ${minimum}`,
    );
  }
  return parsed;
}

export const TICK_INTERVAL_MS = readPositiveNumber(
  "GAME_TICK_INTERVAL_MS",
  1000,
  { integer: true, minimum: 49 },
);
export const GAME_TIME_MULTIPLIERS = Object.freeze([1, 2, 3, 5, 10, 25, 50, 100, 250]);
const initialGameTimeMultiplier = readPositiveNumber("GAME_TIME_MULTIPLIER", 3);
let gameTimeMultiplier = initialGameTimeMultiplier;
const gameClock = createGameClock(initialGameTimeMultiplier);

export function getGameTimeMultiplier() {
  return gameTimeMultiplier;
}

export function setGameTimeMultiplier(multiplier) {
  if (!GAME_TIME_MULTIPLIERS.includes(multiplier)) return false;
  gameClock.setMultiplier(multiplier);
  gameTimeMultiplier = multiplier;
  return true;
}

export function resetGameTimeMultiplier() {
  gameClock.setMultiplier(initialGameTimeMultiplier);
  gameTimeMultiplier = initialGameTimeMultiplier;
}

export function resetGameClock() {
  gameClock.reset();
}

export function getSimulationStatus() {
  return {
    tickIntervalMs: TICK_INTERVAL_MS,
    timeMultiplier: getGameTimeMultiplier(),
    gameElapsedMs: gameClock.getElapsedMs(),
    ...getServerRuntime(),
  };
}
