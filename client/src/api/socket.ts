import { io, type Socket } from "socket.io-client";
import { API_BASE_URL } from "./client";

let socket: Socket | null = null;
let socketToken: string | null = null;
const socketSubscribers = new Set<(socket: Socket | null) => void>();

function notifySocketSubscribers() {
  for (const subscriber of socketSubscribers) {
    subscriber(socket);
  }
}

export function connectSocket(token: string): Socket {
  if (socket && socketToken === token) return socket;
  socket?.disconnect();
  socket = null;
  socketToken = null;
  notifySocketSubscribers();
  socketToken = token;
  socket = io(API_BASE_URL, { auth: { token } });
  notifySocketSubscribers();
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  socketToken = null;
  notifySocketSubscribers();
}

export function getSocket(): Socket | null {
  return socket;
}

export function subscribeSocket(
  subscriber: (socket: Socket | null) => void,
): () => void {
  socketSubscribers.add(subscriber);
  subscriber(socket);
  return () => socketSubscribers.delete(subscriber);
}
