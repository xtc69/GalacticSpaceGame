export const MAP_SYSTEM_COUNT = 4800;
const ORIGINAL_SYSTEM_COUNT = 1200;

export function systemPosition(galaxyId) {
  if (!Number.isInteger(galaxyId) || galaxyId < 1 || galaxyId > MAP_SYSTEM_COUNT) {
    throw new RangeError("System position requires a valid system ID");
  }
  const territory = ((galaxyId - 1) * 37 + 613) % ORIGINAL_SYSTEM_COUNT;
  let column = territory % 40;
  let row = Math.floor(territory / 40);
  if (galaxyId > ORIGINAL_SYSTEM_COUNT) {
    const index = galaxyId - ORIGINAL_SYSTEM_COUNT - 1;
    if (index < 1200) {
      column = index % 80 - 20;
      row = Math.floor(index / 80) - 15;
    } else if (index < 2400) {
      const middle = index - 1200;
      const side = middle % 40;
      column = side < 20 ? side - 20 : side + 20;
      row = Math.floor(middle / 40);
    } else {
      const bottom = index - 2400;
      column = bottom % 80 - 20;
      row = Math.floor(bottom / 80) + 30;
    }
  }
  const firstSeed = Math.imul(galaxyId ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
  const secondSeed = Math.imul(firstSeed ^ 0x6d2b79f5, 0x45d9f3b) >>> 0;
  return {
    x: 3 + (column + 0.12 + 0.76 * firstSeed / 0x1_0000_0000) * 94 / 40,
    y: 3 + (row + 0.12 + 0.76 * secondSeed / 0x1_0000_0000) * 94 / 30,
  };
}

export function planetPositions(galaxyId, count) {
  if (!Number.isInteger(galaxyId) || galaxyId < 1 || !Number.isInteger(count) || count < 1) {
    throw new RangeError("Planet positions require a positive system ID and planet count");
  }
  let state = Math.imul(galaxyId ^ 0x6d2b79f5, 0x45d9f3b) >>> 0;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
  const positions = [];
  for (let index = 0; index < count; index += 1) {
    let position;
    for (let attempt = 0; attempt < 2000; attempt += 1) {
      const candidate = { x: 18 + random() * 64, y: 18 + random() * 64 };
      if (positions.every((other) => Math.hypot(candidate.x - other.x, candidate.y - other.y) >= 14)) {
        position = candidate;
        break;
      }
    }
    if (!position) throw new Error(`Could not place planet ${index + 1} in system ${galaxyId}`);
    positions.push(position);
  }
  return positions;
}

export async function migrateMapLayout(connection) {
  await connection.beginTransaction();
  try {
    const [clock] = await connection.execute("SELECT id FROM game_clock WHERE id = 1 FOR UPDATE");
    if (!clock.length) throw new Error("Simulation clock is unavailable");
    const [completed] = await connection.execute("SELECT id FROM map_layout_migrations WHERE id = 1");
    if (completed.length) {
      await connection.commit();
      return;
    }
    const [systems] = await connection.execute("SELECT id FROM galaxies ORDER BY id");
    const [planets] = await connection.execute("SELECT id, galaxy_id, planet_number FROM planets ORDER BY id");
    async function updatePositions(table, xColumn, yColumn, rows) {
      for (let start = 0; start < rows.length; start += 250) {
        const batch = rows.slice(start, start + 250);
        const cases = batch.map(() => "WHEN ? THEN ?").join(" ");
        const placeholders = batch.map(() => "?").join(", ");
        await connection.execute(
          `UPDATE \`${table}\` SET \`${xColumn}\` = CASE id ${cases} ELSE \`${xColumn}\` END,
           \`${yColumn}\` = CASE id ${cases} ELSE \`${yColumn}\` END WHERE id IN (${placeholders})`,
          [...batch.flatMap(({ id, x }) => [id, x]), ...batch.flatMap(({ id, y }) => [id, y]), ...batch.map(({ id }) => id)],
        );
      }
    }
    await updatePositions("galaxies", "map_x", "map_y", systems.map(({ id }) => ({ id, ...systemPosition(Number(id)) })));
    const positions = new Map();
    const planetRows = planets.map(({ id, galaxy_id: galaxyId, planet_number: planetNumber }) => {
      const systemId = Number(galaxyId);
      if (!positions.has(systemId)) positions.set(systemId, planetPositions(systemId, 10));
      const position = positions.get(systemId)[Number(planetNumber) - 1];
      if (!position) throw new Error(`Invalid planet number ${planetNumber} in system ${systemId}`);
      return { id, ...position };
    });
    await updatePositions("planets", "orbit_x", "orbit_y", planetRows);
    await connection.execute(`UPDATE ships s JOIN planets p ON p.id = s.location_planet_id
      SET s.location_x = p.orbit_x, s.location_y = p.orbit_y`);
    await connection.execute(`UPDATE fleet_movements m JOIN planets p ON p.id = m.destination_planet_id
      SET m.destination_x = p.orbit_x, m.destination_y = p.orbit_y
      WHERE m.status IN ('queued', 'moving')`);
    await connection.execute(`UPDATE ships s JOIN fleet_movements m ON m.ship_id = s.id
      SET s.destination_x = m.destination_x, s.destination_y = m.destination_y
      WHERE m.status IN ('queued', 'moving') AND m.destination_planet_id IS NOT NULL`);
    await connection.execute("INSERT INTO map_layout_migrations (id) VALUES (1)");
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}
