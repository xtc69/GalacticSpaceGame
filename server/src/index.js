import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { createServer } from "http";
import { Server } from "socket.io";
import authRoutes from "./routes/auth.js";
import gameRoutes from "./routes/game.js";
import reportsRoutes from "./routes/reports.js";
import fleetRoutes from "./routes/fleet.js";
import { attachSockets } from "./sockets.js";
import { initializeDatabase, pool } from "./db.js";
import { initializeScheduler, stopScheduler } from "./services/scheduler.js";
import { startGameTicker, stopGameTicker } from "./services/gameTicker.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";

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

app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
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
app.use("/api/fleet", fleetRoutes);
app.get("/api/health", (_req, res) => res.json({ ok: true }));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: CLIENT_ORIGIN, methods: ["GET", "POST"], credentials: true },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin;
    callback(null, !origin || origin === CLIENT_ORIGIN);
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
