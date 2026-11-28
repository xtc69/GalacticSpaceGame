import { Router } from "express";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import { executeQuery, withTransaction } from "../db.js";
import {
  clearRememberCookie,
  getRememberCookieToken,
  REMEMBER_COOKIE_NAME,
  rememberCookieOptions,
  signToken,
  verifyToken,
} from "../auth.js";
import { allocateHomeworld, provisionStartingAssets } from "../services/homeworld.js";

const router = Router();
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomUUID(), 12);

function publicError(res) {
  return res.status(500).json({ error: "Unable to process authentication request" });
}

router.post("/register", async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({
      error: "Username must be 3-24 characters and use only letters, numbers, or underscores",
    });
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Password must be at least 8 characters and at most 72 bytes" });
  }

  try {
    const id = randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);

    await withTransaction(async (connection) => {
      await connection.execute(
        `INSERT INTO players (id, username, passwordHash, credits, \`rank\`, level, guild)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, username, passwordHash, 33_866_871, "Commander", 37, "Guild 435"],
      );
      await connection.execute(
        `INSERT INTO player_stats (player_id, attack, defense, shield, cargo)
         VALUES (?, ?, ?, ?, ?)`,
        [id, 8420, 6310, 5120, 92000],
      );
      const homeworld = await allocateHomeworld(connection, id);
      await provisionStartingAssets(connection, id, homeworld);
    });

    clearRememberCookie(res);
    res.status(201).json({
      token: signToken({ id, username }),
    });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Username already taken" });
    }
    if (error.code === "HOMEWORLD_CAPACITY") {
      return res.status(503).json({ error: "The galaxy has no unclaimed starting planets" });
    }
    console.error("Player registration failed:", error);
    return publicError(res);
  }
});

router.post("/login", async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const rememberMe = req.body?.rememberMe === true;

  try {
    const players = await executeQuery(
      "SELECT id, username, passwordHash FROM players WHERE username = ? LIMIT 1",
      [username],
    );
    const player = players[0];
    const passwordMatches = await bcrypt.compare(
      password,
      player?.passwordHash || DUMMY_PASSWORD_HASH,
    );
    if (!player || !passwordMatches) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    const token = signToken(player, rememberMe ? "30d" : "12h");
    if (rememberMe) {
      res.cookie(REMEMBER_COOKIE_NAME, token, rememberCookieOptions());
    } else {
      clearRememberCookie(res);
    }
    return res.json({ token });
  } catch (error) {
    console.error("Player login failed:", error);
    return publicError(res);
  }
});

router.get("/session", (req, res) => {
  const token = getRememberCookieToken(req);
  if (!token) return res.status(401).json({ error: "No remembered session" });

  try {
    const player = verifyToken(token);
    const refreshedToken = signToken({ id: player.sub, username: player.username }, "30d");
    res.cookie(REMEMBER_COOKIE_NAME, refreshedToken, rememberCookieOptions());
    return res.json({ token: refreshedToken });
  } catch {
    clearRememberCookie(res);
    return res.status(401).json({ error: "Remembered session has expired" });
  }
});

router.post("/logout", (_req, res) => {
  clearRememberCookie(res);
  return res.status(204).end();
});

export default router;
