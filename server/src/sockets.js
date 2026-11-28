import { verifyToken } from "./auth.js";
import { getSimulationStatus } from "./services/simulationConfig.js";

export function attachSockets(io) {
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const user = verifyToken(token);
      if (typeof user.sub !== "string") {
        return next(new Error("Unauthorized"));
      }
      socket.data.userId = user.sub;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(socket.data.userId);
    const sendSimulationStatus = () => {
      socket.emit("simulation:status", getSimulationStatus());
    };

    sendSimulationStatus();
    socket.on("simulation:status:request", sendSimulationStatus);
  });
}
