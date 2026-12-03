import { createHmac, randomBytes, timingSafeEqual } from "crypto";

function sealKey() {
  const secret = process.env.INVENTORY_SEAL_SECRET || process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("INVENTORY_SEAL_SECRET or JWT_SECRET must contain at least 32 bytes");
  }
  return createHmac("sha256", "space-inventory-seal-v1").update(secret).digest();
}

function hmac(label, ...parts) {
  return createHmac("sha256", sealKey()).update([label, ...parts].join("\u0000")).digest("hex");
}

// Keyed hash of an account id; never reversible and never reveals the raw id.
export function accountHash(playerId) {
  return hmac("account", playerId);
}

export function sealShipHold(playerId, shipId, resource, amount) {
  return hmac("hold", playerId, shipId, resource, String(amount));
}

export function isValidSeal(expected, actual) {
  const a = Buffer.from(String(expected), "hex");
  const b = Buffer.from(String(actual), "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function holdRowIsIntact(row) {
  return isValidSeal(sealShipHold(row.player_id, row.ship_id, row.resource, row.amount), row.seal);
}

export function handshakeNonce() {
  return randomBytes(16).toString("hex");
}

export function describeChannel(req) {
  const socket = req.socket;
  const encrypted = Boolean(socket?.encrypted);
  const forwarded = process.env.TRUST_PROXY
    ? req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() === "https"
    : false;
  return {
    secure: encrypted || forwarded,
    protocol: encrypted ? socket.getProtocol?.() ?? null : forwarded ? "TLS (terminated at proxy)" : null,
    cipher: encrypted ? socket.getCipher?.()?.name ?? null : null,
  };
}

export function tlsRequired() {
  return process.env.REQUIRE_TLS === "true"
    || (process.env.NODE_ENV === "production" && process.env.REQUIRE_TLS !== "false");
}

export function requireSecureChannel(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!tlsRequired() || describeChannel(req).secure) return next();
  return res.status(426).json({ error: "A TLS-secured connection is required for this action" });
}
