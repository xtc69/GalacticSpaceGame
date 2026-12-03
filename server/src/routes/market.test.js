import assert from "node:assert/strict";
import test from "node:test";
import express from "express";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "market_test";

const { pool } = await import("../db.js");
const { signToken } = await import("../auth.js");
const { default: router } = await import("./game.js");

test("wallet lists and trades newly supported ores", async (t) => {
  const resources = ["Aetherite", "Cindrium", "Luminite", "Vesperite", "Voidstone"];
  const writes = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      if (sql.includes("FROM market_prices") && sql.includes("WHERE resource IN")) {
        assert.equal((sql.match(/\?/g) ?? []).length, values.length);
        return [resources.filter((name) => values.includes(name)).map((resource) => ({
          resource, price: 50, change: 0, supply: "Low",
        }))];
      }
      if (sql.includes("SELECT price FROM market_prices")) return [[{ price: 50 }]];
      if (sql.includes("SELECT credits FROM players")) return [[{ credits: 500 }]];
      if (sql.includes("FROM player_resources") || sql.includes("FROM wallet_transactions")
        || sql.includes("FROM planet_buildings")) return [[]];
      writes.push({ sql, values });
      return [{ affectedRows: 1 }];
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Authorization: `Bearer ${signToken({ id: "player", username: "test" })}`,
    "Content-Type": "application/json",
  };

  const wallet = await fetch(`${base}/wallet`, { headers });
  assert.equal(wallet.status, 200);
  assert.deepEqual((await wallet.json()).market.map(({ resource }) => resource), resources);

  for (const resource of resources) {
    const response = await fetch(`${base}/wallet/trade`, {
      method: "POST",
      headers,
      body: JSON.stringify({ type: "buy", resource, quantity: 1 }),
    });
    assert.equal(response.status, 200, resource);
    assert.ok(writes.some((entry) => entry.sql.includes("INSERT INTO player_resources")
      && entry.values.includes(resource)));
  }
  const invalid = await fetch(`${base}/wallet/trade`, {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "buy", resource: "Unsupported", quantity: 1 }),
  });
  assert.equal(invalid.status, 400);
});
