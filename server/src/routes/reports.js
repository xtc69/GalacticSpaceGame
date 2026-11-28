import express from "express";
import rateLimit from "express-rate-limit";
import { authMiddleware } from "../auth.js";
import { executeQuery } from "../db.js";
import { sendReportEmail } from "../services/reportService.js";
import { getSchedulerStatus } from "../services/scheduler.js";

const router = express.Router();
router.use(authMiddleware);

const reportGenerationLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 1,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.sub,
  message: { error: "A report was already requested recently" },
});

function handleDatabaseError(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ error: "Unable to process report request" });
}

function requireOwnPlayer(req, res, playerId) {
  if (playerId !== req.user.sub) {
    res.status(404).json({ error: "Player not found" });
    return false;
  }
  return true;
}

router.get("/stats", (_req, res) => {
  return res.json({
    availableStats: [
      { name: "player_stats", description: "General player information and levels" },
      { name: "combat_stats", description: "Combat history and win/loss records" },
      { name: "economy_stats", description: "Resource and credit transactions" },
      { name: "fleet_stats", description: "Fleet composition and status" },
      { name: "comprehensive", description: "All available stats combined" },
    ],
  });
});

router.get("/player/:playerId/stats/:statType", async (req, res) => {
  const { playerId, statType } = req.params;
  if (!requireOwnPlayer(req, res, playerId)) return;

  try {
    let stats = {};
    switch (statType) {
      case "player_stats": {
        const players = await executeQuery(
          `SELECT id, username, credits, \`rank\`, level, guild, created_at
           FROM players WHERE id = ? LIMIT 1`,
          [playerId],
        );
        stats = players[0] || null;
        break;
      }
      case "combat_stats": {
        const combat = await executeQuery(
          `SELECT * FROM combat_logs
           WHERE player_id = ? AND event_date >= DATE_SUB(NOW(), INTERVAL 7 DAY)
           ORDER BY event_date DESC`,
          [playerId],
        );
        stats = {
          totalBattles: combat.length,
          victories: combat.filter((event) => event.outcome === "victory").length,
          defeats: combat.filter((event) => event.outcome === "defeat").length,
          totalDamageDealt: combat.reduce((sum, event) => sum + Number(event.damage_dealt || 0), 0),
          totalDamageTaken: combat.reduce((sum, event) => sum + Number(event.damage_taken || 0), 0),
          recentBattles: combat.slice(0, 10),
        };
        break;
      }
      case "economy_stats": {
        const economy = await executeQuery(
          `SELECT * FROM economy_events
           WHERE player_id = ? AND event_date >= DATE_SUB(NOW(), INTERVAL 7 DAY)
           ORDER BY event_date DESC`,
          [playerId],
        );
        stats = {
          totalTransactions: economy.length,
          totalIncome: economy
            .filter((event) => event.event_type === "income")
            .reduce((sum, event) => sum + Number(event.amount || 0), 0),
          totalExpenses: economy
            .filter((event) => event.event_type === "expense")
            .reduce((sum, event) => sum + Number(event.amount || 0), 0),
          recentEvents: economy.slice(0, 15),
        };
        break;
      }
      case "fleet_stats": {
        const fleet = await executeQuery(
          `SELECT COUNT(*) AS ship_count, SUM(hp) AS total_hp
           FROM ships WHERE player_id = ?`,
          [playerId],
        );
        stats = fleet[0] || { ship_count: 0, total_hp: 0 };
        break;
      }
      case "comprehensive": {
        const [players, combat, economy] = await Promise.all([
          executeQuery(
            `SELECT id, username, credits, \`rank\`, level, guild, created_at
             FROM players WHERE id = ? LIMIT 1`,
            [playerId],
          ),
          executeQuery(
            `SELECT outcome, damage_dealt, damage_taken, event_date
             FROM combat_logs
             WHERE player_id = ? AND event_date >= DATE_SUB(NOW(), INTERVAL 7 DAY)
             ORDER BY event_date DESC`,
            [playerId],
          ),
          executeQuery(
            `SELECT event_type, amount, event_date
             FROM economy_events
             WHERE player_id = ? AND event_date >= DATE_SUB(NOW(), INTERVAL 7 DAY)
             ORDER BY event_date DESC`,
            [playerId],
          ),
        ]);
        stats = {
          playerInfo: players[0] || null,
          combatStats: {
            totalBattles: combat.length,
            victories: combat.filter((event) => event.outcome === "victory").length,
            defeats: combat.filter((event) => event.outcome === "defeat").length,
            winRate: combat.length
              ? Number(((combat.filter((event) => event.outcome === "victory").length / combat.length) * 100).toFixed(2))
              : 0,
            totalDamageDealt: combat.reduce((sum, event) => sum + Number(event.damage_dealt || 0), 0),
            totalDamageTaken: combat.reduce((sum, event) => sum + Number(event.damage_taken || 0), 0),
          },
          economyStats: {
            totalTransactions: economy.length,
            totalIncome: economy
              .filter((event) => event.event_type === "income")
              .reduce((sum, event) => sum + Number(event.amount || 0), 0),
            totalExpenses: economy
              .filter((event) => event.event_type === "expense")
              .reduce((sum, event) => sum + Number(event.amount || 0), 0),
          },
        };
        break;
      }
      default:
        return res.status(400).json({ error: "Invalid stat type" });
    }

    return res.json({ playerId, statType, stats, timestamp: new Date() });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to fetch player report stats:");
  }
});

router.post("/generate", reportGenerationLimit, async (req, res) => {
  try {
    const players = await executeQuery(
      "SELECT email FROM players WHERE id = ? LIMIT 1",
      [req.user.sub],
    );
    if (!players[0]?.email) {
      return res.status(409).json({ error: "Add an email address to your account before requesting reports" });
    }

    const result = await sendReportEmail(req.user.sub);
    return res.json({
      success: true,
      message: "Report generated and sent successfully",
      messageId: result.messageId,
      timestamp: new Date(),
    });
  } catch (error) {
    console.error("Failed to generate player report:", error);
    return res.status(500).json({ error: "Unable to generate report" });
  }
});

router.get("/schedule", async (req, res) => {
  try {
    const reports = await executeQuery(
      `SELECT id, report_type, title, status, email_sent_at, created_at
       FROM reports
       WHERE player_id = ?
       ORDER BY created_at DESC
       LIMIT 20`,
      [req.user.sub],
    );
    return res.json({
      reports,
      schedule: getSchedulerStatus(),
      timestamp: new Date(),
    });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load report schedule:");
  }
});

router.get("/history/:playerId", async (req, res) => {
  const { playerId } = req.params;
  if (!requireOwnPlayer(req, res, playerId)) return;

  try {
    const reports = await executeQuery(
      `SELECT id, report_type, title, status, email_sent_at, created_at
       FROM reports
       WHERE player_id = ?
       ORDER BY created_at DESC
       LIMIT 20`,
      [playerId],
    );
    return res.json({ playerId, reports, timestamp: new Date() });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load report history:");
  }
});

router.get("/status/:reportId", async (req, res) => {
  try {
    const reports = await executeQuery(
      `SELECT id, report_type, title, status, email_sent_at, created_at
       FROM reports
       WHERE id = ? AND player_id = ?
       LIMIT 1`,
      [req.params.reportId, req.user.sub],
    );
    if (reports.length === 0) return res.status(404).json({ error: "Report not found" });
    return res.json({ report: reports[0], timestamp: new Date() });
  } catch (error) {
    return handleDatabaseError(res, error, "Failed to load report status:");
  }
});

export default router;
