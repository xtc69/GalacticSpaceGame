import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";

const secret = "test-only-signing-key-with-at-least-32-bytes";
process.env.JWT_SECRET = secret;
const { attachSockets } = await import("./sockets.js");

function createServer() {
  const io = {
    use(handler) { this.authenticate = handler; },
    on(event, handler) { if (event === "connection") this.onConnection = handler; },
    emit() {},
  };
  attachSockets(io);
  return io;
}

function connect(io, token) {
  const handlers = new Map();
  const socket = {
    handshake: { auth: { token } },
    data: {},
    connected: true,
    rooms: [],
    join(room) { this.rooms.push(room); },
    on(event, handler) { handlers.set(event, handler); },
    emit() {},
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      handlers.get("disconnect")?.();
    },
  };
  let error;
  io.authenticate(socket, (failure) => { error = failure; });
  if (!error) io.onConnection(socket);
  return { socket, error };
}

test("authenticated sockets join only their own player room and expire", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const io = createServer();
  const first = connect(io, jwt.sign({ sub: "player-a" }, secret, { expiresIn: 1 }));
  const second = connect(io, jwt.sign({ sub: "player-b" }, secret, { expiresIn: 2 }));
  assert.ifError(first.error);
  assert.deepEqual(first.socket.rooms, ["player-a"]);
  assert.deepEqual(second.socket.rooms, ["player-b"]);
  t.mock.timers.tick(1000);
  assert.equal(first.socket.connected, false);
  assert.equal(second.socket.connected, true);
  t.mock.timers.tick(1000);
  assert.equal(second.socket.connected, false);
});

test("sockets reject missing expiry and retain long-lived sessions only until expiry", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const io = createServer();
  const noExpiry = connect(io, jwt.sign({ sub: "player-a" }, secret));
  assert.equal(noExpiry.error?.message, "Unauthorized");

  const thirtyDays = 30 * 24 * 60 * 60;
  const session = connect(io, jwt.sign({ sub: "player-a" }, secret, { expiresIn: thirtyDays }));
  assert.ifError(session.error);
  t.mock.timers.tick((2 ** 31) - 1);
  assert.equal(session.socket.connected, true);
  t.mock.timers.tick(thirtyDays * 1000 - ((2 ** 31) - 1));
  assert.equal(session.socket.connected, false);
});

test("sockets reject invalid, expired, and unidentified tokens", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_700_000_000_000 });
  const io = createServer();
  const invalid = jwt.sign({ sub: "player-a" }, "wrong-secret", { expiresIn: 60 });
  const expired = jwt.sign({ sub: "player-a", exp: 1_699_999_999 }, secret);
  const unidentified = jwt.sign({}, secret, { expiresIn: 60 });
  for (const token of [invalid, expired, unidentified]) {
    const result = connect(io, token);
    assert.equal(result.error?.message, "Unauthorized");
    assert.deepEqual(result.socket.rooms, []);
  }
});
