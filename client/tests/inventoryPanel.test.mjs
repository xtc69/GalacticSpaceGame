import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("inventory displays a compact grid without redundant storage headings", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true },
    appType: "custom",
  });
  t.after(() => server.close());
  const { InventoryPanel } = await server.ssrLoadModule("/src/components/InventoryPanel.tsx");
  const { AuthProvider } = await server.ssrLoadModule("/src/context/AuthContext.tsx");
  const html = renderToStaticMarkup(
    React.createElement(AuthProvider, null, React.createElement(InventoryPanel)),
  );
  assert.match(html, /aria-label="Item inventory"/);
  assert.equal((html.match(/aria-label="Empty inventory slot"/g) ?? []).length, 8);
  assert.doesNotMatch(html, /Storage unit|ACCOUNT STORAGE|Ore from rocks|SHIP INVENTORY|inventory-drops-title/);
});
