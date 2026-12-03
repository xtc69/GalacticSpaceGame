import jwt from "jsonwebtoken";

const configuredSecret = process.env.JWT_SECRET;
if (!configuredSecret || Buffer.byteLength(configuredSecret, "utf8") < 32) {
  throw new Error("JWT_SECRET must contain at least 32 bytes of random data");
}

const JWT_SECRET = configuredSecret;

export const REMEMBER_COOKIE_NAME = "space_remember";
export const REMEMBER_SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function signToken(player, expiresIn = "12h") {
  return jwt.sign({ sub: player.id, username: player.username }, JWT_SECRET, {
    algorithm: "HS256",
    expiresIn,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
}

export function isAdminUser(user) {
  const username = typeof user?.username === "string" ? user.username.trim().toLowerCase() : "";
  if (!username) return false;
  const admins = (process.env.ADMIN_USERNAMES || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(username);
}

export function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) {
    return res.status(403).json({ error: "Admin access is required for balance tools" });
  }
  return next();
}

export function getRememberCookieToken(req) {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const cookie = cookieHeader
    .split(";")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${REMEMBER_COOKIE_NAME}=`));
  return cookie ? cookie.slice(REMEMBER_COOKIE_NAME.length + 1) : null;
}

export function rememberCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: REMEMBER_SESSION_MAX_AGE_MS,
  };
}

export function clearRememberCookie(res) {
  const { maxAge: _maxAge, ...options } = rememberCookieOptions();
  res.clearCookie(REMEMBER_COOKIE_NAME, options);
}

export function authMiddleware(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : getRememberCookieToken(req);
  if (!token) return res.status(401).json({ error: "Missing token" });
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
