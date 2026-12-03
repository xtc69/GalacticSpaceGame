import { verifyToken } from "./auth.js";
import { getSimulationStatus } from "./services/simulationConfig.js";
import { createPresence } from "./services/presence.js";

const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export function attachSockets(io) {
  const presence = createPresence();
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const user = verifyToken(token);
      if (
        typeof user.sub !== "string" || !user.sub
        || !Number.isSafeInteger(user.exp) || !Number.isSafeInteger(user.exp * 1000)
      ) {
        return next(new Error("Unauthorized"));
      }
      socket.data.userId = user.sub;
      socket.data.expiresAt = user.exp * 1000;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    if (socket.data.expiresAt <= Date.now()) {
      socket.disconnect(true);
      return;
    }
    let expiryTimer;
    const disconnectAtExpiry = () => {
      const remaining = socket.data.expiresAt - Date.now();
      if (remaining <= 0) {
        socket.disconnect(true);
        return;
      }
      expiryTimer = setTimeout(disconnectAtExpiry, Math.min(remaining, MAX_TIMEOUT_MS));
      expiryTimer.unref();
    };
    socket.join(socket.data.userId);
    io.emit("presence:update", { onlineAccounts: presence.connect(socket.data.userId) });
    socket.on("disconnect", () => {
      clearTimeout(expiryTimer);
      io.emit("presence:update", { onlineAccounts: presence.disconnect(socket.data.userId) });
    });
    const sendSimulationStatus = () => {
      socket.emit("simulation:status", getSimulationStatus());
      socket.emit("presence:update", { onlineAccounts: presence.count });
    };

    socket.on("simulation:status:request", sendSimulationStatus);
    disconnectAtExpiry();
    if (socket.connected) sendSimulationStatus();
  });
}
