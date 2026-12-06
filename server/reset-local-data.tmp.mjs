// Local testing helper. Usage (from the repo root):
//   npm run restart   -> full server restart, data untouched
//   npm run wipe      -> full restart after resetting all player progress and planets (accounts kept)
import dotenv from "dotenv";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(serverDir, ".env") });

if (!process.argv.includes("--wipe")) {
  console.log("Nothing to reset. Pass --wipe to reset player progress, planets, and the market (accounts are kept).");
  process.exit(0);
}

const { initializeDatabase, pool } = await import("./src/db.js");
const { resetAllPlayerProgress } = await import("./src/services/gameReset.js");

try {
  await initializeDatabase();
  const { playersReset } = await resetAllPlayerProgress();
  console.log(`Reset complete: ${playersReset} accounts kept, progress and planets regenerated.`);
} catch (error) {
  console.error("Reset failed:", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
