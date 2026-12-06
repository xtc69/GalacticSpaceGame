import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.ADMIN_USERNAMES = "balance-admin";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "simulation_config_test";
delete process.env.GAME_TIME_MULTIPLIER;

const { getGameTimeMultiplier, getSimulationStatus, resetGameClock, resetGameTimeMultiplier } = await import("./simulationConfig.js");
const { signToken } = await import("../auth.js");
const { default: router } = await import("../routes/game.js");

test("admin speed control defaults to 3x, accepts 3x and 10x, and rejects other values", async (t) => {
  assert.equal(getGameTimeMultiplier(), 3);
  const app = express();
  app.use(express.json(), router);
  const statuses = [];
  app.set("io", { emit(event, status) { if (event === "simulation:status") statuses.push(status); } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  t.after(resetGameTimeMultiplier);
  const url = `http://127.0.0.1:${server.address().port}/admin/simulation-speed`;
  const changeSpeed = (username, timeMultiplier) => fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${signToken({ id: username, username })}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ timeMultiplier }),
  });
  assert.equal((await changeSpeed("player", 10)).status, 403);
  assert.equal((await changeSpeed("balance-admin", 4)).status, 400);
  assert.equal((await changeSpeed("balance-admin", 10)).status, 200);
  assert.equal(getGameTimeMultiplier(), 10);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].timeMultiplier, 10);
  assert.ok(Number.isFinite(statuses[0].gameElapsedMs) && statuses[0].gameElapsedMs >= 0);
  assert.equal((await changeSpeed("balance-admin", 3)).status, 200);
  assert.equal(getGameTimeMultiplier(), 3);
  assert.ok(statuses[1].gameElapsedMs >= statuses[0].gameElapsedMs);
  resetGameTimeMultiplier();
  resetGameClock();
  assert.equal(getGameTimeMultiplier(), 3);
  assert.ok(getSimulationStatus().gameElapsedMs < 1000);
});
