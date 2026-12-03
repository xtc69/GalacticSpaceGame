import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { RESEARCH_DEFINITIONS, RESEARCH_PREREQUISITES } from "../services/researchCatalog.js";

process.env.JWT_SECRET = "test-only-signing-key-with-at-least-32-bytes";
process.env.MYSQL_HOST = "127.0.0.1";
process.env.MYSQL_USER = "test";
process.env.MYSQL_DATABASE = "research_tree_test";

const { pool } = await import("../db.js");
const { signToken } = await import("../auth.js");
const { default: router } = await import("./game.js");

test("research levels require prerequisites, resources, and a real-time queue", async (t) => {
  const completed = new Set(["navigation"]);
  let credits = 20000;
  let titanium = 500;
  let active = null;
  let due = false;
  let snapshot;
  const connection = {
    async beginTransaction() { snapshot = { credits, titanium, active, due, completed: new Set(completed) }; },
    async commit() {},
    async rollback() {
      ({ credits, titanium, active, due } = snapshot);
      completed.clear();
      for (const id of snapshot.completed) completed.add(id);
    },
    release() {},
    async execute(sql, values = []) {
      if (sql.includes("SELECT id FROM players")) return [[{ id: "player" }]];
      if (sql.includes("finishes_at <= UTC_TIMESTAMP")) return [active && due ? [{ researchId: active.researchId }] : []];
      if (sql.includes("FROM research_definitions d")) {
        return [RESEARCH_DEFINITIONS.flatMap((skill) => {
          const dependencies = RESEARCH_PREREQUISITES.filter(([id]) => id === skill.id);
          return (dependencies.length ? dependencies : [[skill.id, null]]).map(([, prerequisiteId]) => ({
            ...skill, prerequisiteId, completed: completed.has(skill.id) ? 1 : 0,
          }));
        })];
      }
      if (sql.includes("LEFT JOIN ore_types o")) {
        return [[{ planetName: "Planet 01", galaxyName: "Home", resource: "Titanium", oreName: "Titanium" }]];
      }
      if (sql.includes("SELECT p.galaxy_id AS galaxyId")) {
        assert.deepEqual(values, ["player", "player"]);
        assert.match(sql, /p\.owner_player_id = \?/);
        assert.match(sql, /ps\.player_id = \? AND ps\.galaxy_id = p\.galaxy_id/);
        return [[{ galaxyId: 1, planetNumber: 1, name: "Test world", resource: "Aetherite", planetType: "forge", tier: "medium", galaxyType: "mining" }]];
      }
      if (sql.includes("SELECT research_id AS researchId, finishes_at")) return [active ? [active] : []];
      if (sql.includes("SELECT research_id FROM player_research_queue")) return [active ? [{ research_id: active.researchId }] : []];
      if (sql.includes("SELECT 1 FROM player_research")) return [completed.has(values[1]) ? [{}] : []];
      if (sql.includes("FROM research_prerequisites rp")) {
        const missing = RESEARCH_PREREQUISITES.find(([id, prerequisite]) => id === values[1] && !completed.has(prerequisite));
        return [missing ? [{ prerequisite_id: missing[1] }] : []];
      }
      if (sql.includes("SET credits = credits -")) {
        if (credits < values[0]) return [{ affectedRows: 0 }];
        credits -= values[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("UPDATE player_resources SET amount")) {
        if (titanium < values[0]) return [{ affectedRows: 0 }];
        titanium -= values[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("INSERT INTO player_research_queue")) {
        active = { researchId: values[1], finishesAt: new Date("2030-01-02T00:00:00Z") };
        assert.equal(values[2], RESEARCH_DEFINITIONS.find((level) => level.id === values[1]).durationSeconds);
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("INSERT IGNORE INTO player_research")) {
        const exists = completed.has(values[1]);
        completed.add(values[1]);
        return [{ affectedRows: exists ? 0 : 1 }];
      }
      if (sql.includes("DELETE FROM player_research_queue")) { active = null; due = false; return [{ affectedRows: 1 }]; }
      if (sql.includes("SELECT experience_points")) return [[{ experience_points: 0, allianceExperienceLevel: 0 }]];
      if (sql.includes("UPDATE players")) return [{ affectedRows: 1 }];
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  const app = express();
  app.use(express.json(), router);
  app.set("io", { to: () => ({ emit() {} }) });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const root = `http://127.0.0.1:${server.address().port}`;
  const base = `${root}/research`;
  const headers = { Authorization: `Bearer ${signToken({ id: "player", username: "Commander" })}` };
  const post = (id) => fetch(`${base}/${id}`, { method: "POST", headers });

  const initial = await (await fetch(`${base}/tree`, { headers })).json();
  assert.equal(initial.homeworld.ore, "Titanium");
  assert.equal(initial.skills.find((level) => level.id === "navigation").completed, true);
  assert.deepEqual(initial.skills.find((level) => level.id === "scanning_2").prerequisites, ["scanning_1"]);
  assert.equal(initial.skills.find((level) => level.id === "scanning_4").available, false);
  assert.equal((await post("scanning_4")).status, 409);
  assert.equal((await post("scanning_2")).status, 409);
  assert.equal((await post("scanning_1")).status, 200);
  assert.equal(credits, 17500);
  assert.equal(titanium, 400);
  assert.equal((await post("fleet")).status, 409);
  const running = await (await fetch(`${base}/tree`, { headers })).json();
  assert.equal(running.activeResearch.researchId, "scanning_1");
  assert.equal(running.skills.find((level) => level.id === "scanning_1").completed, false);
  due = true;
  const updated = await (await fetch(`${base}/tree`, { headers })).json();
  assert.equal(updated.activeResearch, null);
  assert.equal(updated.skills.find((level) => level.id === "scanning_1").completed, true);
  assert.equal((await post("scanning_2")).status, 200);
  assert.equal(credits, 7500);
  assert.equal(titanium, 0);
  due = true;
  await fetch(`${base}/tree`, { headers });
  assert.equal((await post("fleet")).status, 400);
  assert.equal(credits, 7500, "failed resource payment rolls back the credit debit");
  assert.equal((await post("scanning_1")).status, 200);
  assert.equal(credits, 7500, "completed research is not charged twice");
  assert.equal((await post("unknown")).status, 400);
  assert.equal((await fetch(`${base}/tree`)).status, 401);
  const minerals = await fetch(`${root}/exploration/minerals`, { headers });
  assert.deepEqual(await minerals.json(), [{ galaxyId: 1, planetNumber: 1, name: "Test world", resource: "Aetherite", planetType: "forge", tier: "medium", galaxyType: "mining" }]);
  assert.equal((await fetch(`${root}/exploration/minerals`)).status, 401);
});
