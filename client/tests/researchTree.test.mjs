import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("research tree shows progress, locked and planned levels, costs, and child skills", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true },
    appType: "custom",
  });
  t.after(() => server.close());
  const { ResearchSkillNode } = await server.ssrLoadModule("/src/components/ResearchTree.tsx");
  const levels = Array.from({ length: 5 }, (_, index) => ({
    id: `scanning_${index + 1}`,
    name: `Scanner range ${index + 1}`,
    skillId: "scanning_1",
    skillName: "Scanner range",
    branch: "NPC & Alliance",
    level: index + 1,
    available: index < 3,
    completed: index === 0,
    prerequisites: index ? [`scanning_${index}`] : [],
    durationSeconds: 86400,
    credits: 2500,
    titanium: 100,
  }));
  const child = { id: "child", name: "Advanced Scanner", parentId: "scanning_1", levels: [] };
  const parent = { id: "scanning_1", name: "Scanner range", parentId: null, levels };
  const html = renderToStaticMarkup(React.createElement(ResearchSkillNode, {
    skill: parent,
    groups: [parent, child],
    levelsById: new Map(levels.map((level) => [level.id, level])),
    working: null,
    activeResearch: null,
    completeResearch: async () => {},
  }));
  assert.match(html, /1\/5 levels/);
  assert.match(html, /Scanner range level 1: Complete/);
  assert.match(html, /Scanner range level 2: Research/);
  assert.match(html, /Scanner range level 3: Locked/);
  assert.match(html, /Scanner range level 4: Planned/);
  assert.match(html, /100 Titanium/);
  assert.match(html, /Advanced Scanner/);
  assert.match(html, /Requires Scanner range level 1/);
});
