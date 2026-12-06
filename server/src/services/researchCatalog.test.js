import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_DEFINITIONS, RESEARCH_PREREQUISITES } from "./researchCatalog.js";

test("research levels preserve old IDs and form sequential five-level skills", () => {
  const ids = new Set(RESEARCH_DEFINITIONS.map(({ id }) => id));
  assert.equal(ids.size, RESEARCH_DEFINITIONS.length);
  for (const id of ["economy", "trade_1", "fleet", "scanning_1", "scanning_2", "scanning_3", "alliance_experience"]) {
    assert.ok(ids.has(id));
  }
  const groups = new Map();
  for (const level of RESEARCH_DEFINITIONS) {
    assert.ok(level.id.length <= 32);
    if (!groups.has(level.skillId)) groups.set(level.skillId, []);
    groups.get(level.skillId).push(level);
  }
  for (const levels of groups.values()) {
    assert.deepEqual(levels.map(({ level }) => level), [1, 2, 3, 4, 5]);
    for (let index = 1; index < levels.length; index++) {
      assert.ok(RESEARCH_PREREQUISITES.some(([id, prerequisite]) =>
        id === levels[index].id && prerequisite === levels[index - 1].id));
    }
  }
  assert.deepEqual(groups.get("scanning_1").map(({ available }) => available), [true, true, true, false, false]);
});

test("initial profile takes approximately two years to reach 80% of available levels", () => {
  const available = RESEARCH_DEFINITIONS.filter(({ available: isAvailable }) => isAvailable);
  const firstEightyPercent = [...available]
    .sort((a, b) => a.durationSeconds - b.durationSeconds)
    .slice(0, Math.ceil(available.length * 0.8));
  const days = firstEightyPercent.reduce((sum, level) => sum + level.durationSeconds, 0) / 86400;
  assert.equal(firstEightyPercent.length, 68);
  assert.equal(days, 646.5);
});
