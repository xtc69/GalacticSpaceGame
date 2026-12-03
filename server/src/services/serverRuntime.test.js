import test from "node:test";
import assert from "node:assert/strict";
import { getServerRuntime, resetServerRuntime } from "./serverRuntime.js";

test("resetting the game clock preserves the process start", () => {
  const before = getServerRuntime();
  resetServerRuntime();
  const after = getServerRuntime();
  assert.equal(after.processStartedAt, before.processStartedAt);
  assert.ok(after.processUptimeMs >= before.processUptimeMs);
  assert.ok(Date.parse(after.serverStartedAt) >= Date.parse(before.serverStartedAt));
});
