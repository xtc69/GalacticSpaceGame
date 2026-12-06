export function createGameClock(initialMultiplier, now = () => performance.now()) {
  let multiplier = initialMultiplier;
  let accumulatedMs = 0;
  let startedAt = now();

  function getElapsedMs() {
    return accumulatedMs + Math.max(0, now() - startedAt) * multiplier;
  }

  return {
    getElapsedMs,
    setMultiplier(nextMultiplier) {
      const currentTime = now();
      accumulatedMs += Math.max(0, currentTime - startedAt) * multiplier;
      startedAt = currentTime;
      multiplier = nextMultiplier;
    },
    reset() {
      accumulatedMs = 0;
      startedAt = now();
    },
  };
}
