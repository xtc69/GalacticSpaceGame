import assert from "node:assert/strict";
import test from "node:test";
import {
  createGalaxies,
  getGalaxyChartPosition,
  getGalaxyWeather,
  getGalaxySeason,
  getNextGalaxySeasonStart,
  getWeatherColor,
  systemHasMineral,
  GALAXY_COUNT,
} from "../src/components/galaxyData.ts";
import { systemPosition } from "../../server/src/services/mapLayout.js";
import { mapPosition } from "../src/components/mapViewport.ts";

test("real-world seasons change on calendar boundaries, including the year rollover", () => {
  const cases = [
    [new Date(2026, 1, 28, 23, 59), "Winter", new Date(2026, 2, 1), "Spring"],
    [new Date(2026, 2, 1), "Spring", new Date(2026, 5, 1), "Summer"],
    [new Date(2026, 4, 31, 23, 59), "Spring", new Date(2026, 5, 1), "Summer"],
    [new Date(2026, 5, 1), "Summer", new Date(2026, 8, 1), "Autumn"],
    [new Date(2026, 7, 31, 23, 59), "Summer", new Date(2026, 8, 1), "Autumn"],
    [new Date(2026, 8, 1), "Autumn", new Date(2026, 11, 1), "Winter"],
    [new Date(2026, 10, 30, 23, 59), "Autumn", new Date(2026, 11, 1), "Winter"],
    [new Date(2026, 11, 1), "Winter", new Date(2027, 2, 1), "Spring"],
    [new Date(2026, 11, 31), "Winter", new Date(2027, 2, 1), "Spring"],
    [new Date(2028, 1, 29), "Winter", new Date(2028, 2, 1), "Spring"],
  ];
  for (const [date, current, nextDate, next] of cases) {
    assert.equal(getGalaxySeason(date), current);
    assert.equal(getNextGalaxySeasonStart(date).getTime(), nextDate.getTime());
    assert.equal(getGalaxySeason(nextDate), next);
  }
});

test("the full chart contains the expanded universe", () => {
  const galaxies = createGalaxies(3, new Date("2026-07-01"), true);
  assert.equal(galaxies.length, 4800);
  assert.equal(new Set(galaxies.map((galaxy) => galaxy.id)).size, 4800);
  assert.equal(galaxies.find((galaxy) => galaxy.id === 3)?.controlled, true);
  assert.equal(new Set(galaxies.map((galaxy) => galaxy.name)).size, 4800);
  assert.deepEqual(new Set(galaxies.map((galaxy) => galaxy.type)), new Set(["mining", "forge", "archive", "frontier"]));
});

test("the system chart uses the same randomized coordinates as the server", () => {
  const positions = Array.from({ length: GALAXY_COUNT }, (_, index) => getGalaxyChartPosition(index + 1));
  assert.equal(new Set(positions.map(({ x, y }) => `${x},${y}`)).size, GALAXY_COUNT);
  for (let index = 0; index < positions.length; index++) {
    assert.deepEqual(positions[index], systemPosition(index + 1));
  }
  assert.ok(new Set(positions.map(({ x }) => x)).size > 1000);
  assert.ok(new Set(positions.map(({ y }) => y)).size > 1000);
  assert.throws(() => getGalaxyChartPosition(GALAXY_COUNT + 1), RangeError);
  for (let id = 1; id <= 1200; id++) {
    const territory = ((id - 1) * 37 + 613) % 1200;
    const firstSeed = Math.imul(id ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
    const secondSeed = Math.imul(firstSeed ^ 0x6d2b79f5, 0x45d9f3b) >>> 0;
    assert.deepEqual(positions[id - 1], {
      x: 3 + (territory % 40 + 0.12 + 0.76 * firstSeed / 0x1_0000_0000) * 94 / 40,
      y: 3 + (Math.floor(territory / 40) + 0.12 + 0.76 * secondSeed / 0x1_0000_0000) * 94 / 30,
    });
  }
  for (const [minX, maxX, minY, maxY] of [[-50, 0, -50, 0], [100, 150, -50, 0], [-50, 0, 100, 150], [100, 150, 100, 150]]) {
    assert.ok(positions.some(({ x, y }) => x >= minX && x < maxX && y >= minY && y < maxY));
  }
});

test("the full chart fills the viewport at 50% zoom", () => {
  const cells = Array.from({ length: 100 }, () => 0);
  for (let id = 1; id <= GALAXY_COUNT; id++) {
    const position = getGalaxyChartPosition(id);
    const x = mapPosition(position.x, 0.5, 0);
    const y = mapPosition(position.y, 0.5, 0);
    assert.ok(x >= 0 && x < 100 && y >= 0 && y < 100);
    cells[Math.floor(y / 10) * 10 + Math.floor(x / 10)]++;
  }
  assert.ok(cells.every((count) => count >= 10));
});

test("weather colors cover every seasonal system and planet weather", () => {
  assert.equal(getWeatherColor("Clear skies"), "clear");
  assert.equal(getWeatherColor("Electromagnetic storms"), "storm");
  assert.equal(getWeatherColor("Acid rain"), "rain");
  assert.equal(getWeatherColor("Ashfall"), "dust");
  assert.equal(getWeatherColor("Blizzards"), "cold");
  assert.equal(getWeatherColor("Cyclone bands"), "storm");
  for (const season of ["Spring", "Summer", "Autumn", "Winter"]) {
    for (let id = 1; id <= 1200; id++) {
      assert.ok(getWeatherColor(getGalaxyWeather(id, season)));
    }
  }
  assert.throws(() => getWeatherColor("unknown weather"), RangeError);
});

test("ore filtering finds minerals within a system without matching absent minerals", () => {
  assert.equal(systemHasMineral(3, "Titanium"), true);
  assert.equal(systemHasMineral(3, "Dark matter"), true);
  assert.equal(systemHasMineral(3, "Crystals"), false);
});
