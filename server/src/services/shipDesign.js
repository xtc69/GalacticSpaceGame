export const SHIP_DESIGN_BUDGET = 35;
export const SHIP_DESIGN_LEVELS = [
  "sizeLevel",
  "engineLevel",
  "armorLevel",
  "weaponLevel",
  "cargoLevel",
  "fuelLevel",
];

export function validateShipDesign(input) {
  const classId = input?.classId;
  const designName = typeof input?.designName === "string" ? input.designName.trim() : "";
  if (!Number.isSafeInteger(classId) || classId < 1) {
    throw Object.assign(new Error("Choose a valid ship class"), { status: 400 });
  }
  if (!designName || designName.length > 64 || /[\u0000-\u001f\u007f]/.test(designName)) {
    throw Object.assign(new Error("Design name must be 1-64 printable characters"), { status: 400 });
  }

  const levels = {};
  let pointsUsed = 0;
  for (const field of SHIP_DESIGN_LEVELS) {
    const value = input[field];
    if (!Number.isSafeInteger(value) || value < 1 || value > 10) {
      throw Object.assign(new Error(`${field} must be a whole number from 1 to 10`), { status: 400 });
    }
    levels[field] = value;
    pointsUsed += value;
  }
  if (pointsUsed > SHIP_DESIGN_BUDGET) {
    throw Object.assign(new Error(`Design uses ${pointsUsed} points; budget is ${SHIP_DESIGN_BUDGET}`), { status: 400 });
  }

  return { classId, designName, levels, pointsUsed };
}

export function deriveShipDesign(shipClass, levels) {
  const size = levels.sizeLevel;
  const engine = levels.engineLevel;
  const armor = levels.armorLevel;
  const weapons = levels.weaponLevel;
  const cargo = levels.cargoLevel;
  const round = (value) => Math.max(1, Math.round(value));

  return {
    lengthM: 20 + size * 18,
    beamM: 6 + size * 7,
    hpMax: round(shipClass.base_hp * (0.65 + size * 0.07) * (0.7 + armor * 0.08)),
    shieldMax: round(shipClass.base_shield * (0.45 + size * 0.04 + armor * 0.06)),
    attack: round(shipClass.base_attack * (0.4 + weapons * 0.12)),
    defense: round(shipClass.base_defense * (0.55 + armor * 0.1)),
    cargoCapacity: round(shipClass.base_cargo * (0.4 + size * 0.1 + cargo * 0.15)),
    crewCapacity: round(shipClass.crew_capacity * (0.6 + size * 0.08)),
    speedRating: round((8 + engine * 2) / Math.sqrt(size)),
    fuelCapacity: levels.fuelLevel * 200,
    buildCost: Math.round(Number(shipClass.build_cost)
      + size * 3000
      + engine * 3500
      + armor * 2500
      + weapons * 4000
      + cargo * 1000),
    buildTimeMinutes: Math.ceil(
      Number(shipClass.build_time_minutes) * (0.5 + size * 0.1 + armor * 0.025),
    ),
  };
}

export function shipDesignValues(playerId, shipClass, validated) {
  const derived = deriveShipDesign(shipClass, validated.levels);
  return [
    playerId,
    validated.classId,
    validated.designName,
    validated.levels.sizeLevel,
    validated.levels.engineLevel,
    validated.levels.armorLevel,
    validated.levels.weaponLevel,
    validated.levels.cargoLevel,
    validated.levels.fuelLevel,
    derived.lengthM,
    derived.beamM,
    SHIP_DESIGN_BUDGET,
    validated.pointsUsed,
    derived.hpMax,
    derived.shieldMax,
    derived.attack,
    derived.defense,
    derived.cargoCapacity,
    derived.crewCapacity,
    derived.speedRating,
    derived.buildCost,
    derived.buildTimeMinutes,
  ];
}
