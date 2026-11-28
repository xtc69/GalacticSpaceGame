import { getServerRuntime } from "./serverRuntime.js";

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
export const GAME_TIME_MULTIPLIER = readPositiveNumber("GAME_TIME_MULTIPLIER", 1);

export function getSimulationStatus() {
  return {
    tickIntervalMs: TICK_INTERVAL_MS,
    timeMultiplier: GAME_TIME_MULTIPLIER,
    ...getServerRuntime(),
  };
}
