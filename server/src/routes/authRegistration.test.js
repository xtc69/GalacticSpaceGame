import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import bcrypt from "bcryptjs";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "auth_registration_test";
delete process.env.SMTP_HOST;
delete process.env.PUBLIC_CLIENT_URL;

const { pool } = await import("../db.js");
const { verifyToken } = await import("../auth.js");
const { default: router } = await import("./auth.js");

test("registration and login do not require email verification or SMTP", async (t) => {
  const players = new Map();
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values) {
      if (sql.includes("INSERT INTO players")) {
        assert.match(sql, /email_verified/);
        assert.match(sql, /VALUES \(\?, \?, \?, \?, FALSE,/);
        const [id, username, passwordHash, email] = values;
        if (players.has(username)) throw Object.assign(new Error("Duplicate"), { code: "ER_DUP_ENTRY" });
        players.set(username, { id, username, passwordHash, email, email_verified: 0 });
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("FROM players WHERE username")) return [[players.get(values[0])].filter(Boolean)];
      if (sql.includes("FROM planets") && sql.includes("FOR UPDATE")) {
        return [[{ id: 1, name: "Home", orbit_x: 0, orbit_y: 0 }]];
      }
      if (sql.includes("FROM game_clock")) return [[{ game_time_at: new Date() }]];
      if (sql.includes("FROM player_items")) return [[]];
      if (sql.includes("FROM ship_classes")) return [[{ id: 1, base_hp: 1, base_shield: 1, base_attack: 1, base_defense: 1, base_cargo: 1, crew_capacity: 1 }]];
      if (/^(INSERT|UPDATE|DELETE)/.test(sql.trim())) return [{ affectedRows: 1 }];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(`${base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const credentials = { username: "Commander", password: "password123" };
  assert.equal((await post("/register", { ...credentials, email: "invalid" })).status, 400);
  const registered = await post("/register", { ...credentials, email: "player@example.test" });
  assert.equal(registered.status, 201);
  const { token } = await registered.json();
  assert.equal(verifyToken(token).sub, players.get("Commander").id);
  assert.equal(players.get("Commander").email, "player@example.test");
  assert.equal(players.get("Commander").email_verified, 0);
  assert.equal((await post("/login", credentials)).status, 200);
  assert.equal((await post("/login", { ...credentials, password: "wrong" })).status, 401);
  assert.equal((await post("/register", { ...credentials, email: "player@example.test" })).status, 409);

  const passwordHash = await bcrypt.hash("password123", 4);
  players.set("Pending", { id: "pending", username: "Pending", passwordHash, email_verified: 0 });
  players.set("Legacy", { id: "legacy", username: "Legacy", passwordHash, email: null, email_verified: 1 });
  assert.equal((await post("/login", { username: "Pending", password: "password123" })).status, 200);
  assert.equal((await post("/login", { username: "Legacy", password: "password123" })).status, 200);
});
