import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_MAP_VIEWPORT, GALAXY_MAP_HALF_EXTENT, GALAXY_MIN_ZOOM, centerMapOn, mapPosition, panMap, zoomMap } from "../src/components/mapViewport.ts";

test("zoom keeps the cursor's map position anchored and clamps its range", () => {
  const view = zoomMap(DEFAULT_MAP_VIEWPORT, 2, 30, 70);
  assert.equal(mapPosition(30, view.zoom, view.x), 30);
  assert.equal(mapPosition(70, view.zoom, view.y), 70);
  assert.equal(zoomMap(view, 100).zoom, 5);
  assert.deepEqual(zoomMap(view, 0.01), { zoom: 1, x: 10, y: -10 });
});

test("the galaxy chart zooms out to 50% while preserving the cursor anchor", () => {
  const view = zoomMap(DEFAULT_MAP_VIEWPORT, 0.8, 30, 70, GALAXY_MIN_ZOOM);
  assert.equal(mapPosition(30, view.zoom, view.x), 30);
  assert.equal(mapPosition(70, view.zoom, view.y), 70);
  const widest = zoomMap(view, 0.01, 50, 50, GALAXY_MIN_ZOOM);
  assert.equal(widest.zoom, 0.5);
  assert.deepEqual(panMap(widest, 500, -500), { zoom: 0.5, x: 25, y: -25 });
  assert.equal(zoomMap(widest, 0.5, 50, 50, GALAXY_MIN_ZOOM).zoom, 0.5);
  assert.deepEqual(zoomMap(widest, 2, 50, 50, GALAXY_MIN_ZOOM), { zoom: 1, x: -5, y: 5 });
});

test("panning works at full view and stays bounded across zoom levels", () => {
  assert.deepEqual(panMap(DEFAULT_MAP_VIEWPORT, 500, -500), { zoom: 1, x: 50, y: -50 });
  const view = panMap(zoomMap(DEFAULT_MAP_VIEWPORT, 2), 500, -500);
  assert.deepEqual(view, { zoom: 2, x: 100, y: -100 });
  assert.deepEqual(zoomMap(view, 0.5), { zoom: 1, x: 50, y: -50 });
  for (const [x, y] of [[0, 0], [100, 0], [0, 100], [100, 100]]) {
    const centered = centerMapOn(DEFAULT_MAP_VIEWPORT, x, y, 1);
    assert.equal(mapPosition(x, centered.zoom, centered.x), 50);
    assert.equal(mapPosition(y, centered.zoom, centered.y), 50);
  }
});

test("centering puts a map point under the viewport centre when bounds allow it", () => {
  const view = centerMapOn(DEFAULT_MAP_VIEWPORT, 60, 40, 2);
  assert.equal(view.zoom, 2);
  assert.equal(mapPosition(60, view.zoom, view.x), 50);
  assert.equal(mapPosition(40, view.zoom, view.y), 50);
  assert.equal(centerMapOn({ zoom: 4, x: 0, y: 0 }, 50, 50, 2).zoom, 4);
});

test("the expanded galaxy chart can pan and center on outer systems at every zoom", () => {
  for (const zoom of [0.5, 1, 3]) {
    const view = { zoom, x: 0, y: 0 };
    for (const [x, y] of [[-44, -44], [144, 144]]) {
      const centered = centerMapOn(view, x, y, zoom, GALAXY_MAP_HALF_EXTENT);
      assert.equal(mapPosition(x, zoom, centered.x), 50);
      assert.equal(mapPosition(y, zoom, centered.y), 50);
    }
    assert.equal(panMap(view, 10000, 0, GALAXY_MAP_HALF_EXTENT).x, 100 * zoom);
  }
});
