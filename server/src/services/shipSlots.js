import { DRYDOCK_RESEARCH_IDS, SHIP_BERTH_RESEARCH_IDS } from "./researchCatalog.js";

export const BASE_SHIP_SLOTS = 4;
export const MAX_SHIP_SLOTS = BASE_SHIP_SLOTS + SHIP_BERTH_RESEARCH_IDS.length;
const DRYDOCK_REDUCTION_PER_LEVEL = 0.1;

export async function getBuildTimeMultiplier(run, playerId) {
  const rows = await run(
    `SELECT research_id FROM player_research
     WHERE player_id = ? AND research_id IN (${DRYDOCK_RESEARCH_IDS.map(() => "?").join(",")})`,
    [playerId, ...DRYDOCK_RESEARCH_IDS],
  );
  return 1 - DRYDOCK_REDUCTION_PER_LEVEL * rows.length;
}

// `run` is (sql, params) => rows, so it works with pool queries and transaction connections.
export async function getShipSlots(run, playerId) {
  const rows = await run(
    `SELECT research_id FROM player_research
     WHERE player_id = ? AND research_id IN (${SHIP_BERTH_RESEARCH_IDS.map(() => "?").join(",")})`,
    [playerId, ...SHIP_BERTH_RESEARCH_IDS],
  );
  return { total: BASE_SHIP_SLOTS + rows.length, max: MAX_SHIP_SLOTS };
}
