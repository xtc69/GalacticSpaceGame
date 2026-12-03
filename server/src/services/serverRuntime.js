const processStartedAt = Date.now();
let serverStartedAt = processStartedAt;

export function resetServerRuntime() {
  serverStartedAt = Date.now();
}

export function getServerRuntime() {
  const now = Date.now();
  const uptimeMs = now - serverStartedAt;
  return {
    serverStartedAt: new Date(serverStartedAt).toISOString(),
    processStartedAt: new Date(processStartedAt).toISOString(),
    processUptimeMs: now - processStartedAt,
    uptimeMs,
  };
}
