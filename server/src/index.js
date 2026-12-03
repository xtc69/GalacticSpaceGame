import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { createServer } from "http";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import authRoutes from "./routes/auth.js";
import gameRoutes from "./routes/game.js";
import reportsRoutes from "./routes/reports.js";
import fleetRoutes from "./routes/fleet.js";
import inventoryRoutes from "./routes/shipInventory.js";
import { requireSecureChannel } from "./services/inventorySecurity.js";
import { createServer as createHttpsServer } from "https";
import { readFileSync } from "node:fs";
import { attachSockets } from "./sockets.js";
import { initializeDatabase, pool } from "./db.js";
import { initializeScheduler, stopScheduler } from "./services/scheduler.js";
import { startGameTicker, stopGameTicker } from "./services/gameTicker.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const CLIENT_ORIGINS = new Set(
  (process.env.CLIENT_ORIGIN || "http://localhost:4000,http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const CLIENT_DIST = resolve(dirname(fileURLToPath(import.meta.url)), "../../client/dist");
const CLIENT_INDEX = join(CLIENT_DIST, "index.html");

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be a valid TCP port");
}

if (process.env.TRUST_PROXY) {
  const proxyHops = Number(process.env.TRUST_PROXY);
  if (!Number.isInteger(proxyHops) || proxyHops < 1) {
    throw new Error("TRUST_PROXY must be a positive integer");
  }
  app.set("trust proxy", proxyHops);
}

function isAllowedClientOrigin(origin, request) {
  if (!origin || CLIENT_ORIGINS.has(origin)) return true;

  try {
    const forwardedProtocol = process.env.TRUST_PROXY
      ? request.headers["x-forwarded-proto"]?.split(",")[0]?.trim()
      : null;
    const protocol = forwardedProtocol || (request.socket.encrypted ? "https" : "http");
    return origin === `${protocol}://${request.headers.host}`;
  } catch {
    return false;
  }
}

app.use((request, response, next) => {
  response.set("X-Content-Type-Options", "nosniff");
  if (request.secure || request.socket.encrypted) {
    response.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});
app.use((request, response, next) => cors({
  origin: (origin, callback) =>
    callback(null, isAllowedClientOrigin(origin, request)),
  credentials: true,
})(request, response, next));
app.use(express.json({ limit: "16kb" }));
app.use("/api/auth", rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many authentication attempts; try again later" },
}));

app.use("/api/auth", authRoutes);
app.use("/api/game", gameRoutes);
app.use("/api/reports", reportsRoutes);
app.use(["/api/fleet/designs", "/api/fleet/build"], requireSecureChannel);
app.use("/api/fleet", fleetRoutes);
app.use("/api/inventory", inventoryRoutes);
app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

if (existsSync(CLIENT_INDEX)) {
  app.use(express.static(CLIENT_DIST));
  app.get("*", (request, response, next) => {
    response.sendFile(CLIENT_INDEX, (error) => {
      if (error) next(error);
    });
  });
}

const httpServer = process.env.TLS_KEY_FILE && process.env.TLS_CERT_FILE
  ? createHttpsServer({
    key: readFileSync(process.env.TLS_KEY_FILE),
    cert: readFileSync(process.env.TLS_CERT_FILE),
    minVersion: "TLSv1.2",
  }, app)
  : createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: [...CLIENT_ORIGINS],
    methods: ["GET", "POST"],
    credentials: true,
  },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin;
    callback(null, isAllowedClientOrigin(origin, request));
  },
});
app.set("io", io);
attachSockets(io);

// Initialize database and start scheduler
async function startup() {
  try {
    console.log("Initializing database...");
    await initializeDatabase();
    console.log("Database initialized successfully");

    console.log("Initializing report scheduler...");
    initializeScheduler();
    startGameTicker(io);

    httpServer.listen(PORT, () => {
      console.log(`Space server listening on http://localhost:${PORT}`);
      console.log("Authenticated game API and live Socket.IO updates are ready");
    });
  } catch (error) {
    console.error("Error during startup:", error);
    await pool.end();
    process.exit(1);
  }
}

startup();

// Graceful shutdown
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("Shutting down gracefully...");
  stopScheduler();
  stopGameTicker();
  io.close(() => {
    pool.end()
      .then(() => console.log("Server closed"))
      .catch((error) => {
        console.error("Error closing MySQL connections:", error);
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
