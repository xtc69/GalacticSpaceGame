const PREFIXES = [
  "Astra", "Bore", "Caeli", "Dara", "Eri", "Fara", "Gale", "Heli",
  "Iona", "Jora", "Kiri", "Luma", "Mira", "Novi", "Orea", "Pyra",
  "Quiri", "Rhea", "Sola", "Tali", "Ursa", "Vela", "Wyna", "Xera",
  "Yara", "Zori", "Arda", "Cira", "Dena", "Kora", "Liri", "Nera",
];
const SUFFIXES = [
  "dor", "lia", "mere", "nus", "ria", "th", "vara", "xis",
  "dell", "far", "mond", "nora", "port", "syl", "tide", "voss",
];

export function getPlanetName(galaxyId, planetNumber) {
  const index = (galaxyId - 1) * 10 + planetNumber - 1;
  const mixed = (Math.imul(index, 7919) + 1543) % (PREFIXES.length * SUFFIXES.length);
  return `${PREFIXES[mixed % PREFIXES.length]}${SUFFIXES[Math.floor(mixed / PREFIXES.length)]} ${galaxyId}-${planetNumber}`;
}

export async function migratePlanetNames(connection) {
  await connection.beginTransaction();
  try {
    await connection.execute("SELECT id FROM game_clock WHERE id = 1 FOR UPDATE");
    const [planets] = await connection.execute(
      `SELECT id, galaxy_id AS galaxyId, planet_number AS planetNumber
       FROM planets WHERE name = CONCAT('Planet ', LPAD(planet_number, 2, '0'))
       FOR UPDATE`,
    );
    for (let start = 0; start < planets.length; start += 250) {
      const batch = planets.slice(start, start + 250);
      const ids = batch.map((planet) => planet.id);
      const placeholders = ids.map(() => "?").join(", ");
      const cases = batch.map(() => "WHEN ? THEN ?").join(" ");
      await connection.execute(
        `UPDATE planets SET name = CASE id ${cases} ELSE name END
         WHERE id IN (${placeholders})`,
        [...batch.flatMap((planet) => [planet.id, getPlanetName(planet.galaxyId, planet.planetNumber)]), ...ids],
      );
      await connection.execute(
        `UPDATE ships s JOIN planets p ON p.id = s.location_planet_id
         SET s.location_name = p.name
         WHERE p.id IN (${placeholders})
           AND s.location_name = CONCAT('Planet ', LPAD(p.planet_number, 2, '0'))`,
        ids,
      );
      await connection.execute(
        `UPDATE ships s JOIN fleet_movements m ON m.ship_id = s.id AND m.status = 'moving'
         JOIN planets p ON p.id = m.destination_planet_id
         SET s.destination_name = p.name
         WHERE p.id IN (${placeholders})
           AND s.destination_name = CONCAT('Planet ', LPAD(p.planet_number, 2, '0'))`,
        ids,
      );
      await connection.execute(
        `UPDATE fleet_movements m JOIN planets p ON p.id = m.destination_planet_id
         SET m.destination_name = p.name
         WHERE p.id IN (${placeholders}) AND m.status IN ('queued', 'moving')
           AND m.destination_name = CONCAT('Planet ', LPAD(p.planet_number, 2, '0'))`,
        ids,
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}
