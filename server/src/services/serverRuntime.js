const serverStartedAt = Date.now();

export function getServerRuntime() {
  const uptimeMs = Date.now() - serverStartedAt;
  return {
    serverStartedAt: new Date(serverStartedAt).toISOString(),
    uptimeMs,
  };
}
