import assert from "node:assert/strict";
import test from "node:test";
import { awardExperience, getExperienceAward, getLevelForExperience } from "./experience.js";

test("command center levels use cumulative XP thresholds", () => {
  assert.equal(getLevelForExperience(0), 1);
  assert.equal(getLevelForExperience(99), 1);
  assert.equal(getLevelForExperience(100), 2);
  assert.equal(getLevelForExperience(399), 2);
  assert.equal(getLevelForExperience(400), 3);
});

test("activity XP combines a base award with completed mining output", () => {
  assert.equal(getExperienceAward("mining", 0), 0);
  assert.equal(getExperienceAward("mining", 1), 1);
  assert.equal(getExperienceAward("mining", 20), 3);
  assert.equal(getExperienceAward("mining", 5000), 100);
  assert.equal(getExperienceAward("exploration"), 20);
});

test("Shared Knowledge increases XP by ten percent per completed level", async () => {
  let updatedExperience;
  let researchLevel = 0;
  const connection = {
    async execute(sql, values) {
      if (sql.includes("SELECT experience_points")) {
        assert.deepEqual(values, ["alliance_experience", "alliance_experience_2", "alliance_experience_3", "alliance_experience_4", "alliance_experience_5", "player"]);
        return [[{ experience_points: 100, allianceExperienceLevel: researchLevel }]];
      }
      if (sql.includes("UPDATE players")) {
        updatedExperience = values[0];
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  for (const [level, award] of [[0, 20], [1, 22], [3, 26], [5, 30]]) {
    researchLevel = level;
    assert.equal(await awardExperience(connection, "player", "exploration"), award);
    assert.equal(updatedExperience, 100 + award);
  }
});
