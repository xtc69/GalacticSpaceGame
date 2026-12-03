import assert from "node:assert/strict";
import test from "node:test";
import {
  getDefaultWindowLayouts,
  loadWindowLayouts,
  saveWindowLayouts,
} from "../src/components/windowLayout.ts";

test("settings migrate the old full-screen default without changing other layouts", () => {
  let saved = JSON.stringify({
    console: { left: 5, top: 5, width: 50, height: 50, opacity: 80 },
    settings: { left: 0, top: 0, width: 100, height: 100, opacity: 75 },
  });
  globalThis.localStorage = {
    getItem: () => saved,
    setItem: (_, value) => { saved = value; },
  };

  const layouts = loadWindowLayouts();
  assert.deepEqual(layouts.console, { left: 5, top: 5, width: 50, height: 50, opacity: 80 });
  assert.deepEqual(layouts.settings, { ...getDefaultWindowLayouts().settings, opacity: 75 });

  layouts.settings = { left: 0, top: 0, width: 100, height: 100, opacity: 75 };
  saveWindowLayouts(layouts);
  assert.deepEqual(loadWindowLayouts().settings, layouts.settings);
  delete globalThis.localStorage;
});
