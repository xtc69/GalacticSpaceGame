// The first-level IDs are retained so existing completed research remains valid.
const RESEARCH_SKILLS = [
  { id: "navigation", name: "Navigation", branch: "NPC & Alliance" },
  { id: "engineering", name: "Engineering", branch: "Fleet" },
  { id: "economy", name: "Economic Foundations", branch: "Economy" },
  { id: "intelligence", name: "Intelligence", branch: "NPC & Alliance" },
  { id: "fleet", name: "Fleet Doctrine", branch: "Fleet" },
  { id: "trade_1", name: "Trade Networks", branch: "Economy", requires: "economy" },
  { id: "industry_1", name: "Industrial Planning", branch: "Economy", requires: "economy" },
  { id: "ship_weapons", name: "Weapon Systems", branch: "Fleet", requires: "fleet" },
  { id: "ship_shields", name: "Shield Systems", branch: "Fleet", requires: "fleet" },
  { id: "ship_hull", name: "Hull Reinforcement", branch: "Fleet", requires: "fleet" },
  { id: "scanning_1", name: "Scanner range", branch: "NPC & Alliance", availableLevels: 3 },
  { id: "alliance_member_slots", name: "Alliance Charter", branch: "NPC & Alliance" },
  { id: "alliance_experience", name: "Shared Knowledge", branch: "NPC & Alliance" },
  { id: "npc_diplomacy", name: "NPC Diplomacy", branch: "NPC & Alliance" },
  { id: "alliance_logistics", name: "Alliance Logistics", branch: "NPC & Alliance" },
  { id: "npc_intelligence", name: "Intelligence Network", branch: "NPC & Alliance" },
  {
    id: "shipyard_berths",
    name: "Shipyard Berths",
    branch: "Shipbuilding",
    availableLevels: 3,
    balance: [
      { durationSeconds: 12 * 3600, credits: 5000, titanium: 200 },
      { durationSeconds: 2 * 86400, credits: 20000, titanium: 800 },
      { durationSeconds: 5 * 86400, credits: 60000, titanium: 2500 },
    ],
  },
  {
    id: "drydock",
    name: "Drydock Efficiency",
    branch: "Shipbuilding",
    requires: "shipyard_berths",
    availableLevels: 3,
    balance: [
      { durationSeconds: 86400, credits: 8000, titanium: 300 },
      { durationSeconds: 3 * 86400, credits: 25000, titanium: 1000 },
      { durationSeconds: 7 * 86400, credits: 80000, titanium: 3000 },
    ],
  },
];

export const SHIP_BERTH_RESEARCH_IDS = ["shipyard_berths", "shipyard_berths_2", "shipyard_berths_3"];
export const DRYDOCK_RESEARCH_IDS = ["drydock", "drydock_2", "drydock_3"];

const LEVEL_NAMES = ["I", "II", "III", "IV", "V"];
const LEVEL_BALANCE = [
  { durationSeconds: 86400, credits: 2500, titanium: 100 },
  { durationSeconds: 3 * 86400, credits: 10000, titanium: 400 },
  { durationSeconds: 9 * 86400, credits: 30000, titanium: 1500 },
  { durationSeconds: 30 * 86400, credits: 100000, titanium: 6000 },
  { durationSeconds: 60 * 86400, credits: 250000, titanium: 15000 },
];

function levelId(skill, level) {
  if (level === 1) return skill.id;
  return `${skill.id.replace(/_1$/, "")}_${level}`;
}

export const RESEARCH_DEFINITIONS = RESEARCH_SKILLS.flatMap((skill) =>
  LEVEL_NAMES.map((levelName, index) => {
    const level = index + 1;
    return {
      id: levelId(skill, level),
      name: `${skill.name} ${levelName}`,
      branch: skill.branch,
      skillId: skill.id,
      skillName: skill.name,
      level,
      available: level <= (skill.availableLevels ?? LEVEL_NAMES.length),
      ...(skill.balance?.[index] ?? LEVEL_BALANCE[index]),
    };
  }),
);

export const RESEARCH_PREREQUISITES = RESEARCH_SKILLS.flatMap((skill) => [
  ...(skill.requires ? [[skill.id, skill.requires]] : []),
  ...LEVEL_NAMES.slice(1).map((_, index) => [levelId(skill, index + 2), levelId(skill, index + 1)]),
]);

export const ALLIANCE_EXPERIENCE_IDS = RESEARCH_DEFINITIONS
  .filter((definition) => definition.skillId === "alliance_experience")
  .map(({ id }) => id);
