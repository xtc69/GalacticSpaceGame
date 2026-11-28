import { create } from 'zustand';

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

interface GameState {
  ships: Ship[];
  pilots: Pilot[];
  environment: EnvironmentState;
  
  // Actions
  setEnvironment: (env: Partial<EnvironmentState>) => void;
  tickGameLoop: () => void;
}

export const useGameStore = create<GameState>((set) => ({
  ships: [
    { id: '1', name: 'Explorer-1', hull: 100, maxHull: 100 }
  ],
  pilots: [
    { id: 'p1', name: 'Commander X', heatResistance: 0.3, stamina: 100 }
  ],
  environment: {
    temperature: 120, // Lava planet heat wave
    hazardActive: true,
    drainRate: 5,
  },

  setEnvironment: (env) => set((state) => ({
    environment: { ...state.environment, ...env }
  })),

  // This runs on a fixed interval (e.g., every 1 second) instead of every frame
  tickGameLoop: () => set((state) => {
    if (!state.environment.hazardActive) return state;

    const updatedPilots = state.pilots.map((pilot) => {
      const mitigation = Math.max(0.1, 1 - pilot.heatResistance);
      const damage = state.environment.drainRate * mitigation;
      return {
        ...pilot,
        stamina: Math.max(0, pilot.stamina - damage)
      };
    });

    const updatedShips = state.ships.map((ship) => {
      const damage = state.environment.drainRate * 0.5;
      return {
        ...ship,
        hull: Math.max(0, ship.hull - damage)
      };
    });

    return {
      pilots: updatedPilots,
      ships: updatedShips
    };
  })
}));