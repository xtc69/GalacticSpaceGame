export interface ResearchNode {
  id: string;
  name: string;
  description: string;
  branch: 'mining' | 'fleet' | 'colony' | 'thermal';
  tier: number;
  cost: {
    credits: number;
    darkMatter?: number;
    researchTimeSeconds: number;
  };
  prerequisites: string[]; // Node IDs required before unlocking
  isUnlocked: boolean;
  effects: {
    maxColoniesBonus?: number;
    pilotHeatResistBonus?: number;
    miningMultiplier?: number;
    unlocksPlanetTier?: number;
  };
}

export const RESEARCH_TREE: Record<string, ResearchNode> = {
  'mining_1': {
    id: 'mining_1',
    name: 'Basic Extraction Techniques',
    description: 'Increases mining output and unlocks dark matter extraction.',
    branch: 'mining',
    tier: 1,
    cost: { credits: 1000, researchTimeSeconds: 60 },
    prerequisites: [],
    isUnlocked: false,
    effects: { miningMultiplier: 1.05 }
  },
  'colony_2': {
    id: 'colony_2',
    name: 'Tier 1 Expansion',
    description: 'Allows controlling a second colony.',
    branch: 'colony',
    tier: 2,
    cost: { credits: 5000, darkMatter: 50, researchTimeSeconds: 300 },
    prerequisites: ['colony_1'],
    isUnlocked: false,
    effects: { maxColoniesBonus: 1 }
  },
  'thermal_1': {
    id: 'thermal_1',
    name: 'Thermal Insulation Plating',
    description: 'Reduces environmental stamina drain on high temperature planets.',
    branch: 'thermal',
    tier: 1,
    cost: { credits: 1500, researchTimeSeconds: 120 },
    prerequisites: [],
    isUnlocked: false,
    effects: { pilotHeatResistBonus: 0.15 }
  }
};