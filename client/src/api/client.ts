const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(body.error || "Request failed", res.status);
  }
  return body as T;
}

export const api = {
  login: (username: string, password: string, rememberMe = false) =>
    request<{ token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password, rememberMe }),
    }),
  session: () => request<{ token: string }>("/api/auth/session"),
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  register: (username: string, password: string, email: string) =>
    request<{ token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password, email }),
    }),
  me: (token: string) => request<Player>("/api/game/me", {}, token),
  exploredSystems: (token: string) =>
    request<ExplorationStatus>("/api/game/exploration", {}, token),
  surveyedMinerals: (token: string) =>
    request<Array<{
      galaxyId: number;
      planetNumber: number;
      x: number;
      y: number;
      name: string;
      resource: string;
      planetType: HomePlanet["type"];
      tier: HomePlanet["tier"];
      galaxyType: HomePlanet["type"];
    }>>(
      "/api/game/exploration/minerals",
      {},
      token,
    ),
  scanSystems: (token: string) =>
    request<SystemScanResult>("/api/game/exploration/scan", { method: "POST" }, token),
  fleet: async (token: string) => {
    const ships = await request<Array<Omit<Ship, "movement"> & { movement: Omit<ShipMovement, "sampledAt"> | null }>>("/api/game/fleet", {}, token);
    const sampledAt = performance.now();
    return ships.map((ship) => ({
      ...ship,
      movement: ship.movement ? { ...ship.movement, sampledAt } : null,
    }));
  },
  mining: (token: string) =>
    request<HomeworldMiningStatus>("/api/game/mining", {}, token),
  miningLocation: (token: string, shipId: string) =>
    request<MiningLocation>(
      `/api/game/mining/location/${encodeURIComponent(shipId)}`,
      {},
      token,
    ),
  scanPlanetRocks: (token: string, shipId: string) =>
    request<{ success: boolean }>(
      `/api/game/mining/location/${encodeURIComponent(shipId)}/scan`,
      { method: "POST" },
      token,
    ),
  selectMiningRock: (token: string, shipId: string, rockId: number) =>
    request<{ success: boolean }>(
      `/api/game/mining/location/${encodeURIComponent(shipId)}/target`,
      { method: "PUT", body: JSON.stringify({ rockId }) },
      token,
    ),
  stopMining: (token: string, shipId: string) =>
    request<{ success: boolean }>(
      `/api/game/mining/location/${encodeURIComponent(shipId)}/target`,
      { method: "DELETE" },
      token,
    ),
  assignMiningWorkers: (token: string, workersAssigned: number) =>
    request<{ success: boolean; planetId: number; workersAssigned: number }>(
      "/api/game/mining/workers",
      { method: "PUT", body: JSON.stringify({ workersAssigned }) },
      token,
    ),
  planetMining: (token: string, galaxyId: number, planetNumber: number) =>
    request<PlanetMiningStatus>(
      `/api/game/mining/planet/${galaxyId}/${planetNumber}`,
      {},
      token,
    ),
  assignPlanetMiningWorkers: (
    token: string,
    galaxyId: number,
    planetNumber: number,
    workersAssigned: number,
  ) =>
    request<{ success: boolean; planetId: number; workersAssigned: number }>(
      `/api/game/mining/planet/${galaxyId}/${planetNumber}/workers`,
      { method: "PUT", body: JSON.stringify({ workersAssigned }) },
      token,
    ),
  planetConstruction: (token: string, galaxyId: number, planetNumber: number) =>
    request<PlanetConstructionStatus>(
      `/api/game/planet/${galaxyId}/${planetNumber}/buildings`,
      {},
      token,
    ),
  placePlanetBuilding: (
    token: string,
    galaxyId: number,
    planetNumber: number,
    slotIndex: number,
    buildingType: PlanetBuildingType,
  ) =>
    request<PlanetConstructionStatus>(
      `/api/game/planet/${galaxyId}/${planetNumber}/buildings`,
      {
        method: "PUT",
        body: JSON.stringify({ slotIndex, buildingType }),
      },
      token,
    ),
  adminSetPlanetOre: (
    token: string,
    galaxyId: number,
    planetNumber: number,
    oreReserve: number,
  ) =>
    request<{ success: boolean; oreReserve: number }>(
      `/api/game/admin/planet/${galaxyId}/${planetNumber}/ore-reserve`,
      { method: "PUT", body: JSON.stringify({ oreReserve }) },
      token,
    ),
  adminSetSimulationSpeed: (token: string, timeMultiplier: number) =>
    request<{ timeMultiplier: number }>(
      "/api/game/admin/simulation-speed",
      { method: "PUT", body: JSON.stringify({ timeMultiplier }) },
      token,
    ),
  adminMetrics: (token: string) =>
    request<AdminMetrics>("/api/game/admin/metrics", {}, token),
  adminResetProgress: (token: string) =>
    request<{ success: boolean; playersReset: number }>(
      "/api/game/admin/reset-progress",
      { method: "POST" },
      token,
    ),
  research: (token: string) =>
    request<{ researchIds: string[] }>("/api/game/research", {}, token),
  researchTree: (token: string) =>
    request<ResearchTreeData>("/api/game/research/tree", {}, token),
  completeResearch: (token: string, researchId: string) =>
    request<{ researchId: string; completed: boolean; started: boolean }>(
      `/api/game/research/${encodeURIComponent(researchId)}`,
      { method: "POST" },
      token,
    ),
  adminSetPlanetBuilding: (
    token: string,
    galaxyId: number,
    planetNumber: number,
    slotIndex: number,
    buildingType: PlanetBuildingType,
    level: number,
  ) =>
    request<PlanetConstructionStatus>(
      `/api/game/admin/planet/${galaxyId}/${planetNumber}/buildings`,
      { method: "PUT", body: JSON.stringify({ slotIndex, buildingType, level }) },
      token,
    ),
  adminRemovePlanetBuilding: (
    token: string,
    galaxyId: number,
    planetNumber: number,
    slotIndex: number,
  ) =>
    request<PlanetConstructionStatus>(
      `/api/game/admin/planet/${galaxyId}/${planetNumber}/buildings/${slotIndex}`,
      { method: "DELETE" },
      token,
    ),
  combatLog: (token: string) => request<CombatEvent[]>("/api/game/combat-log", {}, token),
  economy: (token: string) => request<MarketEntry[]>("/api/game/economy", {}, token),
  oreStock: (token: string) =>
    request<{ ores: Array<{ resource: string; held: number; mined: number }> }>("/api/game/ore-stock", {}, token),
  wallet: (token: string) => request<WalletStatus>("/api/game/wallet", {}, token),
  trade: (token: string, type: "buy" | "sell", resource: string, quantity: number) =>
    request<{ success: boolean; credits: number }>("/api/game/wallet/trade", {
      method: "POST",
      body: JSON.stringify({ type, resource, quantity }),
    }, token),
  refuel: (token: string, shipId: string, hubPlanetId: number) =>
    request<{ success: boolean; credits: number; shipId: string; fuel: number }>(
      "/api/game/wallet/refuel",
      { method: "POST", body: JSON.stringify({ shipId, hubPlanetId }) },
      token,
    ),
};

export const API_BASE_URL = API_URL;

export interface AdminMetricSample {
  at: number;
  gameTime: string | null;
  speed: number;
  players: number;
  credits: number;
  oreHeld: number;
  oreMined: number;
  ships: number;
  shipsBuilding: number;
  shipsDocked: number;
  shipsMoving: number;
  prices: Record<string, number>;
  priceIndex: number;
  creditsFromSales: number;
  creditsSpent: number;
  transactions: number;
  battles: number;
  attackerWins: number;
  defenderWins: number;
  casualties: number;
  pvpRewards: number;
  combatEvents: number;
  drops: number;
  dropsLooted: number;
}

export interface AdminMetrics {
  intervalMs: number;
  speeds: number[];
  samples: AdminMetricSample[];
}

export interface Player {
  id: string;
  username: string;
  accountCreatedAt: string;
  credits: number;
  rank: string;
  level: number;
  experiencePoints: number;
  guild: string;
  isAdmin: boolean;
  homePlanet: HomePlanet;
  stats: {
    attack: number;
    defense: number;
    shield: number;
    cargo: number;
  };
}

export interface HomePlanet {
  id: number;
  galaxyId: number;
  galaxyName: string;
  name: string;
  planetNumber: number;
  x: number;
  y: number;
  type: "mining" | "forge" | "archive" | "frontier";
  resource: string;
  level: number;
  tier: "safe" | "medium" | "hardcore";
  activity: "PvE" | "PvP" | "PvE / PvP";
}

export interface ExplorationStatus {
  galaxyIds: number[];
  surveyedGalaxyIds: number[];
}

export interface ResearchTreeData {
  homeworld: { planetName: string; galaxyName: string; ore: string };
  activeResearch: { researchId: string; finishesAt: string } | null;
  skills: Array<{
    id: string;
    name: string;
    branch: string;
    skillId: string;
    skillName: string;
    level: number;
    available: boolean;
    durationSeconds: number;
    credits: number;
    titanium: number;
    completed: boolean;
    prerequisites: string[];
  }>;
}

export interface SystemScanResult extends ExplorationStatus {
  discoveredGalaxy: { id: number; name: string } | null;
  surveyedHomeSystem: boolean;
  newlyDiscoveredWorlds: number;
  scanRangeLy: number;
  experienceAwarded: number;
}

export interface ShipMovement {
  id: number;
  destinationName: string;
  destinationGalaxyId: number;
  destinationPlanetNumber: number;
  elapsedGameSeconds: number;
  durationGameSeconds: number;
  timeMultiplier: number;
  sampledAt: number;
  fuelTotal: number;
  fuelConsumed: number;
}

export interface Ship {
  id: string;
  name: string;
  location: string;
  locationPlanetId?: number | null;
  locationGalaxyId?: number | null;
  locationPlanetNumber?: number | null;
  movement?: ShipMovement | null;
  hp: number;
  hpMax: number;
  shield: number;
  status: "docked" | "idle" | "combat" | "patrol" | string;
  className: string | null;
  miningTool: string | null;
  designId?: string | null;
  designName?: string | null;
  lengthM?: number | null;
  beamM?: number | null;
  speedRating?: number;
  attack?: number;
  defense?: number;
  cargoCapacity?: number;
  crewCount?: number;
  fuel: number;
  fuelCapacity: number;
}

export interface HomeworldMiningStatus {
  planetName: string;
  resource: string;
  workersAvailable: number;
  workersAssigned: number;
  oreMined: number;
  cutterAvailable: boolean;
  orePerCycle: number;
  cycleSeconds: number;
  cycleElapsedSeconds: number;
  timeMultiplier: number;
  resourceSummary?: Array<{
    resource: string;
    totalMined: number;
    orePerCycle: number;
  }>;
}

export interface PlanetMiningStatus extends HomeworldMiningStatus {
  planetId: number;
  oreReserve: number;
  mineable: boolean;
}

export interface MiningLocation {
  location: { name: string | null; galaxyName?: string; kind: "planet" | "untracked" } | null;
  players: Array<{ username: string; isSelf: boolean }>;
  scanned: boolean;
  timeMultiplier?: number;
  miningCycle: {
    rockId: number;
    elapsedGameSeconds: number;
    cycleSeconds: number;
    laserLevel?: number;
    timeMultiplier: number;
  } | null;
  rocks: Array<{
    id: number;
    fieldId: number;
    fieldSlot: number;
    resource: string;
    distanceKm: number;
    oreRemaining: number;
    selected: boolean;
    canMine: boolean;
  }>;
}

export type PlanetBuildingType =
  | "dark_matter_mine"
  | "sand_mine"
  | "research_lab"
  | "fuel_factory"
  | "ship_parts"
  | "liquid_extractor"
  | "colony_center";

export interface PlanetBuilding {
  slotIndex: number;
  buildingType: PlanetBuildingType;
  level: number;
}

export interface PlanetConstructionStatus {
  owned: boolean;
  capacity: number;
  buildings: PlanetBuilding[];
}

export interface CombatEvent {
  id: string;
  time: number;
  message: string;
  outcome: "victory" | "defeat" | string;
}

export interface MarketEntry {
  resource: string;
  price: number;
  change: number;
  supply: string;
}

export interface WalletTransaction {
  id: number;
  type: "buy" | "sell" | "refuel" | "purchase";
  resource: string;
  quantity: number;
  unitPrice: number;
  totalCredits: number;
  details: string;
  createdAt: string;
}

export interface FuelHub {
  planetId: number;
  planetName: string;
  galaxyName: string;
  fuelStock: number;
}

export interface WalletStatus {
  credits: number;
  resources: Array<{ resource: string; amount: number }>;
  transactions: WalletTransaction[];
  fuelHubs: FuelHub[];
  market: MarketEntry[];
}

export interface FleetShip {
  id: string;
  name: string;
  class_name: string | null;
  status: string;
  location_x: number;
  location_y: number;
  hp: number;
  hp_max: number;
  shield: number;
  shield_max: number;
  attack: number;
  defense: number;
  mining_tool: string | null;
  laser_cutter_owned: boolean | number;
  design_name?: string | null;
  length_m?: number | null;
  beam_m?: number | null;
}

export interface FleetClass {
  id: number;
  class_name: string;
  base_attack: number;
  base_defense: number;
  base_shield: number;
  base_hp: number;
  base_cargo: number;
  build_cost: number;
  build_time_minutes: number;
  crew_capacity: number;
}

export interface ShipDesign {
  id: string;
  class_id: number;
  class_name: string;
  design_name: string;
  size_level: number;
  engine_level: number;
  armor_level: number;
  weapon_level: number;
  cargo_level: number;
  fuel_level: number;
  length_m: number;
  beam_m: number;
  budget_points: number;
  points_used: number;
  hp_max: number;
  shield_max: number;
  attack: number;
  defense: number;
  cargo_capacity: number;
  crew_capacity: number;
  speed_rating: number;
  build_cost: number;
  build_time_minutes: number;
}

export interface ShipDesignInput {
  classId: number;
  designName: string;
  sizeLevel: number;
  engineLevel: number;
  armorLevel: number;
  weaponLevel: number;
  cargoLevel: number;
  fuelLevel: number;
}

export interface FleetFormation {
  id: string;
  fleet_name: string;
  formation: string;
  ship_count: number;
}

export interface FleetEngagement {
  id: string;
  attacker_name: string;
  defender_name: string;
  status: string;
}

export interface NearbyPlayer {
  id: string;
  username: string;
  ship_count: number;
  distance: number;
}

export interface FleetUpdate {
  resources: Array<"ships" | "fleets" | "engagements" | "mining">;
}

export interface InventoryItem {
  id: string;
  itemKey: string;
  name: string;
  itemLevel: number;
}

export interface ShipInventory {
  shipId: string;
  name: string;
  capacity: number;
  used: number;
  tampered: number;
  ore: Array<{ resource: string; amount: number }>;
  items: InventoryItem[];
}

export interface PvpDrop {
  id: string;
  kind: "ore" | "item";
  name: string;
  amount: number;
}

export interface TlsHandshake {
  secure: boolean;
  required: boolean;
  ok: boolean;
  protocol: string | null;
  cipher: string | null;
  accountHash: string;
  nonce: string;
  issuedAt: string;
}

export const inventoryApi = {
  handshake: (token: string) =>
    request<TlsHandshake>("/api/inventory/handshake", { cache: "no-store" }, token),
  ships: (token: string) =>
    request<{ ships: ShipInventory[] }>("/api/inventory/ship-inventory", {}, token),
  transfer: (token: string, shipId: string, direction: "load" | "unload", resource: string, amount: number) =>
    request<{ success: boolean }>(`/api/inventory/ship/${encodeURIComponent(shipId)}/inventory/${direction}`, {
      method: "POST",
      body: JSON.stringify({ resource, amount }),
    }, token),
  drops: (token: string) =>
    request<{ drops: PvpDrop[] }>("/api/inventory/drops", {}, token),
  loot: (token: string, dropId: string) =>
    request<{ success: boolean }>(`/api/inventory/drops/${encodeURIComponent(dropId)}/loot`, { method: "POST" }, token),
};

export interface FleetBuildResult {
  success: boolean;
  message: string;
}

export interface FleetMoveResult {
  success: boolean;
  message: string;
}

export const fleetApi = {
  inventory: (token: string) =>
    request<{ items: InventoryItem[] }>("/api/fleet/inventory", {}, token),
  moveToPlanet: (token: string, shipId: string, galaxyId: number, planetNumber: number, speed: "warp" | "slow" = "warp") =>
    request<FleetMoveResult>("/api/fleet/move/planet", {
      method: "POST",
      body: JSON.stringify({ shipId, galaxyId, planetNumber, speed }),
    }, token),
  stopMovement: (token: string, shipId: string) =>
    request<FleetMoveResult>("/api/fleet/move/stop", {
      method: "POST",
      body: JSON.stringify({ shipId }),
    }, token),
  ships: (token: string) =>
    request<{ ships: FleetShip[] }>("/api/fleet/ships", {}, token),
  shipSlots: (token: string) =>
    request<{ total: number; max: number }>("/api/fleet/slots", {}, token),
  equipMiningTool: (token: string, shipId: string, equipped: boolean, itemId?: string) =>
    request<{ success: boolean }>(`/api/fleet/ship/${encodeURIComponent(shipId)}/mining-tool`, {
      method: "PUT",
      body: JSON.stringify({ equipped, itemId }),
    }, token),
  classes: (token: string) =>
    request<{ classes: FleetClass[] }>("/api/fleet/classes", {}, token),
  designs: (token: string) =>
    request<{ designs: ShipDesign[] }>("/api/fleet/designs", {}, token),
  saveDesign: (token: string, design: ShipDesignInput) =>
    request<{ design: ShipDesign }>("/api/fleet/designs", {
      method: "POST",
      body: JSON.stringify(design),
    }, token),
  updateDesign: (token: string, id: string, design: ShipDesignInput) =>
    request<{ design: ShipDesign }>(`/api/fleet/designs/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(design),
    }, token),
  deleteDesign: (token: string, id: string) =>
    request<{ success: boolean }>(`/api/fleet/designs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }, token),
  buildDesign: (token: string, designId: string, shipName: string) =>
    request<FleetBuildResult>("/api/fleet/build", {
      method: "POST",
      body: JSON.stringify({ designId, shipName }),
    }, token),
  formations: (token: string) =>
    request<{ fleets: FleetFormation[] }>("/api/fleet/fleets", {}, token),
  create: (token: string, fleetName: string) =>
    request<{ fleet: { id: string; name: string; formation: string } }>(
      "/api/fleet/fleet/create",
      { method: "POST", body: JSON.stringify({ fleetName, formation: "line" }) },
      token,
    ),
  addShip: (token: string, fleetId: string, shipId: string) =>
    request<{ success: boolean; message: string }>(
      `/api/fleet/fleet/${encodeURIComponent(fleetId)}/add-ship`,
      { method: "POST", body: JSON.stringify({ shipId }) },
      token,
    ),
  engage: (token: string, targetPlayerId: string, attackingFleetId: string) =>
    request<{ success: boolean; message: string; engagementId: string; status: string }>(
      "/api/fleet/engage",
      { method: "POST", body: JSON.stringify({ targetPlayerId, attackingFleetId }) },
      token,
    ),
  engagements: (token: string) =>
    request<{ engagements: FleetEngagement[] }>("/api/fleet/engagements", {}, token),
  nearby: (token: string) =>
    request<{ nearbyPlayers: NearbyPlayer[] }>("/api/fleet/nearby", {}, token),
  build: (token: string, classId: number, shipName: string) =>
    request<FleetBuildResult>(
      "/api/fleet/build",
      { method: "POST", body: JSON.stringify({ classId, shipName }) },
      token,
    ),
  move: (
    token: string,
    shipId: string,
    destX: number,
    destY: number,
    destName?: string,
  ) =>
    request<FleetMoveResult>(
      "/api/fleet/move",
      { method: "POST", body: JSON.stringify({ shipId, destX, destY, destName }) },
      token,
    ),
};
