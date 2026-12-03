import { create } from "zustand";

export interface Pilot {
  id: string;
  name: string;
  heatResistance: number; // e.g., 0.5 (50% reduction)
  stamina: number;
}

export interface Ship {
  id: string;
  name: string;
  hull: number;
  maxHull: number;
}

export interface EnvironmentState {
  temperature: number; // e.g., 120°C on a lava planet
  hazardActive: boolean;
  drainRate: number; // stats lost per tick
}

export interface MiningOps {
  darkMatterWorkers: number;
  sandMineWorkers: number;
  liquidExtractorWorkers: number;
}

export interface Planet {
  id: string;
  name: string;
  tier: number; // Tier 1 starting planet vs higher tiers
  isHomeworld: boolean;
  isColony: boolean;
  miningOps: MiningOps;
}

interface GameState {
  // Existing state
  ships: Ship[];
  pilots: Pilot[];
  environment: EnvironmentState;

  // New Planet & Colony State
  planets: Record<string, Planet>;
  startingPlanetId: string | null;
  currentPlanetId: string | null; // Tracks planet currently landed on
  maxColonies: number;

  // Actions
  setEnvironment: (env: Partial<EnvironmentState>) => void;
  selectStartingPlanet: (planetId: string) => void;
  landOnPlanet: (planetId: string) => void;
  updateWorkers: (
    planetId: string,
    opType: keyof MiningOps,
    count: number,
  ) => void;
  tickGameLoop: () => void;
}

export const useGameStore = create<GameState>((set, get) => ({
  // Default Ships & Pilots
  ships: [{ id: "1", name: "Explorer-1", hull: 100, maxHull: 100 }],
  pilots: [
    { id: "p1", name: "Commander X", heatResistance: 0.3, stamina: 100 },
  ],
  environment: {
    temperature: 120,
    hazardActive: true,
    drainRate: 5,
  },

  // Initial Planet State
  planets: {
    "planet-06": {
      id: "planet-06",
      name: "Planet 06",
      tier: 1,
      isHomeworld: true,
      isColony: true,
      miningOps: {
        darkMatterWorkers: 0,
        sandMineWorkers: 0,
        liquidExtractorWorkers: 0,
      },
    },
    "planet-09": {
      id: "planet-09",
      name: "Sable Expanse 09",
      tier: 2,
      isHomeworld: false,
      isColony: false,
      miningOps: {
        darkMatterWorkers: 0,
        sandMineWorkers: 0,
        liquidExtractorWorkers: 0,
      },
    },
  },
  startingPlanetId: "planet-06",
  currentPlanetId: "planet-06", // Default landed location
  maxColonies: 1, // Enforce single starting colony rule

  // Update environmental hazards
  setEnvironment: (env) =>
    set((state) => ({
      environment: { ...state.environment, ...env },
    })),

  // 1. Select Starting Planet (Enforces Tier 1 requirement)
  selectStartingPlanet: (planetId: string) => {
    const targetPlanet = get().planets[planetId];

    if (!targetPlanet) {
      console.error(`Planet with ID ${planetId} does not exist.`);
      return;
    }

    if (targetPlanet.tier !== 1) {
      console.warn(
        `Cannot select ${targetPlanet.name}: Starting planet must be Tier 1.`,
      );
      return;
    }

    set((state) => ({
      startingPlanetId: planetId,
      currentPlanetId: planetId, // Automatically dock on starting planet
      planets: {
        ...state.planets,
        [planetId]: {
          ...targetPlanet,
          isHomeworld: true,
          isColony: true,
        },
      },
    }));
  },

  // 2. Switch Command System to Landed Planet
  landOnPlanet: (planetId: string) => {
    const targetPlanet = get().planets[planetId];
    if (!targetPlanet) {
      console.error(`Target planet ${planetId} not found.`);
      return;
    }

    set(() => ({
      currentPlanetId: planetId, // Updates command system context dynamically
    }));
  },

  // 3. Update Workforce Allocation per Landed Planet
  updateWorkers: (planetId: string, opType: keyof MiningOps, count: number) => {
    set((state) => {
      const planet = state.planets[planetId];
      if (!planet) return state;

      return {
        planets: {
          ...state.planets,
          [planetId]: {
            ...planet,
            miningOps: {
              ...planet.miningOps,
              [opType]: count,
            },
          },
        },
      };
    });
  },

  // 4. Game Loop Tick (With fix for updatedPilots)
  tickGameLoop: () =>
    set((state) => {
      if (!state.environment.hazardActive) return state;

      const updatedPilots = state.pilots.map((pilot) => {
        const mitigation = Math.max(0.1, 1 - pilot.heatResistance);
        const damage = state.environment.drainRate * mitigation;
        return {
          ...pilot,
          stamina: Math.max(0, pilot.stamina - damage),
        };
      });

      const updatedShips = state.ships.map((ship) => {
        const damage = state.environment.drainRate * 0.5;
        return {
          ...ship,
          hull: Math.max(0, ship.hull - damage),
        };
      });

      return {
        pilots: updatedPilots,
        ships: updatedShips,
      };
    }),
}));
