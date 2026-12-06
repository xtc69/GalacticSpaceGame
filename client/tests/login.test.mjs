import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("login offers the Discord invite without submitting the form", async (t) => {
  const previousStorage = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null };
  t.after(() => {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
  });
  const server = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
  });
  t.after(() => server.close());
  const { AuthProvider } = await server.ssrLoadModule("/src/context/AuthContext.tsx");
  const { Login } = await server.ssrLoadModule("/src/pages/Login.tsx");
  const html = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(Login)));
  assert.match(html, /<h1>Galactic Frontier<\/h1>/);
  assert.match(html, /class="app-logo login__logo" aria-hidden="true">⚔<\/div>/);
  assert.doesNotMatch(html, /PvP dashboard sign-in/);
  assert.match(html, /<button type="submit"[^>]*>Log In<\/button>/);
  assert.match(html, /<a class="login__discord" href="https:\/\/discord\.gg\/cPr7bAXds" target="_blank" rel="noopener noreferrer">/);
  assert.match(html, /<svg aria-hidden="true"[^>]*>/);
  assert.match(html, /Join our Discord<\/a>/);
  assert.ok(html.indexOf("Log In</button>") < html.indexOf("Join our Discord"));
  assert.doesNotMatch(html, /Resend verification email/);
  const oldLinkHtml = renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(Login, { verificationToken: "old-token" })));
  assert.match(oldLinkHtml, /Email verification is no longer required\. You can log in\./);
});
