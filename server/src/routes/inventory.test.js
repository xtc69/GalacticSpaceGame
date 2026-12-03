import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

test("refits move account-owned cutters without allowing cross-account access", async (t) => {
  process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
  process.env.MYSQL_HOST ||= "127.0.0.1";
  process.env.MYSQL_USER ||= "test";
  process.env.MYSQL_DATABASE ||= "inventory_test";
  const { pool } = await import("../db.js");
  const { signToken } = await import("../auth.js");
  const { default: router } = await import("./fleet.js");
  t.after(() => pool.end());

  const ships = [
    { id: "s1", player_id: "a", status: "idle", mining_tool: "laser_cutter" },
    { id: "s2", player_id: "a", status: "idle", mining_tool: null },
    { id: "s3", player_id: "b", status: "idle", mining_tool: null },
  ];
  const items = [{ id: "i1", player_id: "a", item_key: "laser_cutter", equipped_ship_id: "s1" }];
  t.mock.method(pool, "getConnection", async () => ({
    async execute(sql, values) {
      if (sql.includes("FROM game_clock")) return [[{ game_time_at: "2026-01-01" }]];
      if (sql.includes("FROM player_items i JOIN item_definitions")) {
        assert.match(sql, /i\.player_id = \?/);
        return [items.filter((item) => item.player_id === values[0] && item.equipped_ship_id === null)
          .map((item) => ({ id: item.id, itemKey: item.item_key, name: "Laser cutter", itemLevel: 1 }))];
      }
      if (sql.includes("FROM ships WHERE")) {
        return [ships.filter((ship) => ship.id === values[0] && ship.player_id === values[1])];
      }
      if (sql.includes("SELECT id FROM player_items")) {
        assert.match(sql, /player_id = \?/);
        const available = sql.includes("equipped_ship_id IS NULL");
        return [items.filter((item) => item.player_id === values[0]
          && item.item_key === "laser_cutter"
          && (available ? item.equipped_ship_id === null : item.equipped_ship_id === values[1])
          && (!sql.includes("AND id = ?") || item.id === values[1]))];
      }
      if (sql.startsWith("UPDATE player_items")) {
        const item = items.find((entry) => entry.id === values[1] && entry.player_id === values[2]);
        assert.ok(item);
        item.equipped_ship_id = values[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE ships")) {
        const ship = ships.find((entry) => entry.id === values[1] && entry.player_id === values[2]);
        assert.ok(ship);
        ship.mining_tool = values[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("UPDATE planet_mining")) return [{ affectedRows: 0 }];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
  }));
  const app = express();
  app.use(express.json(), router);
  app.set("io", { to: () => ({ emit() {} }) });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const refit = (user, ship, body) => fetch(`http://127.0.0.1:${server.address().port}/ship/${ship}/mining-tool`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${signToken({ id: user, username: user })}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const inventory = async (user) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/inventory`, {
      headers: { Authorization: `Bearer ${signToken({ id: user, username: user })}` },
    });
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };

  assert.equal((await refit("b", "s1", { equipped: false })).status, 404);
  assert.equal((await refit("a", "s1", { equipped: false })).status, 200);
  assert.equal(items[0].equipped_ship_id, null);
  assert.equal(ships[0].mining_tool, null);
  assert.deepEqual((await inventory("a")).map((item) => item.id), ["i1"]);
  assert.deepEqual(await inventory("b"), []);
  assert.equal((await refit("b", "s3", { equipped: true, itemId: "i1" })).status, 409);
  assert.equal((await refit("a", "s2", { equipped: true, itemId: "i1" })).status, 200);
  assert.equal(items[0].equipped_ship_id, "s2");
  assert.equal(ships[1].mining_tool, "laser_cutter");
  ships[1].status = "moving";
  assert.equal((await refit("a", "s2", { equipped: false })).status, 409);
  assert.equal(items[0].equipped_ship_id, "s2");
});
