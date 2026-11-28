const API_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:4000"
).replace(/\/+$/, "");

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
  register: (username: string, password: string) =>
    request<{ token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  me: (token: string) => request<Player>("/api/game/me", {}, token),
  fleet: (token: string) => request<Ship[]>("/api/game/fleet", {}, token),
  mining: (token: string) =>
    request<HomeworldMiningStatus>("/api/game/mining", {}, token),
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
  combatLog: (token: string) => request<CombatEvent[]>("/api/game/combat-log", {}, token),
  economy: (token: string) => request<MarketEntry[]>("/api/game/economy", {}, token),
};

export const API_BASE_URL = API_URL;

export interface Player {
  id: string;
  username: string;
  credits: number;
  rank: string;
  level: number;
  guild: string;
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

export interface Ship {
  id: string;
  name: string;
  location: string;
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
}

export interface PlanetMiningStatus extends HomeworldMiningStatus {
  planetId: number;
  oreReserve: number;
  mineable: boolean;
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

export interface FleetBuildResult {
  success: boolean;
  message: string;
}

export interface FleetMoveResult {
  success: boolean;
  message: string;
}

export const fleetApi = {
  ships: (token: string) =>
    request<{ ships: FleetShip[] }>("/api/fleet/ships", {}, token),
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
