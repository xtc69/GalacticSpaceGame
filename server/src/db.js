import mysql from "mysql2/promise";

export const GALAXY_COUNT = 1200;
export const PLANETS_PER_GALAXY = 10;

const GALAXY_NAME_PREFIXES = [
  "Aster", "Vesper", "Nacre", "Orion", "Cinder", "Lumen",
  "Sable", "Thal", "Umbral", "Cael", "Morrow", "Eidolon",
];
const GALAXY_NAME_SUFFIXES = [
  "Reach", "Veil", "Drift", "Crown", "Expanse", "Haven",
  "Spiral", "March", "Basin", "Rift", "Halo", "Frontier",
];

function databaseConfig() {
  const database = process.env.MYSQL_DATABASE;
  const port = Number(process.env.MYSQL_PORT || 3306);

  if (!process.env.MYSQL_HOST || !process.env.MYSQL_USER) {
    throw new Error("MYSQL_HOST and MYSQL_USER must be configured");
  }
  if (!database || !/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error("MYSQL_DATABASE must contain only letters, numbers, and underscores");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MYSQL_PORT must be a valid TCP port");
  }

  return {
    host: process.env.MYSQL_HOST,
    port,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database,
    waitForConnections: true,
    timezone: "Z",
    connectionLimit: 10,
    queueLimit: 100,
    connectTimeout: 10000,
    ...(process.env.MYSQL_SSL === "true"
      ? { ssl: { rejectUnauthorized: true } }
      : {}),
  };
}

let pool = mysql.createPool(databaseConfig());

async function ensureIndex(connection, tableName, indexName, columns) {
  const [rows] = await connection.execute(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?
     LIMIT 1`,
    [tableName, indexName],
  );
  if (rows.length === 0) {
    await connection.execute(
      `ALTER TABLE \`${tableName}\` ADD INDEX \`${indexName}\` (${columns})`,
    );
  }
}

async function ensureColumn(connection, tableName, columnName, definition) {
  const [rows] = await connection.execute(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
     LIMIT 1`,
    [tableName, columnName],
  );
  if (rows.length === 0) {
    await connection.execute(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definition}`,
    );
  }
}

async function insertSeedRows(connection, table, columns, rows) {
  const batchSize = 250;
  const columnSql = columns.map((column) => `\`${column}\``).join(", ");
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const rowPlaceholders = `(${columns.map(() => "?").join(", ")})`;
    const placeholders = batch.map(() => rowPlaceholders).join(", ");
    await connection.execute(
      `INSERT IGNORE INTO \`${table}\` (${columnSql}) VALUES ${placeholders}`,
      batch.flat(),
    );
  }
}

async function upsertGalaxyRows(connection, rows) {
  const columns = ["id", "name", "map_x", "map_y", "star_type"];
  const batchSize = 250;
  const columnSql = columns.map((column) => `\`${column}\``).join(", ");
  const rowPlaceholders = `(${columns.map(() => "?").join(", ")})`;
  const updates = ["name", "map_x", "map_y", "star_type"]
    .map((column) => `\`${column}\` = VALUES(\`${column}\`)`)
    .join(", ");

  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const placeholders = batch.map(() => rowPlaceholders).join(", ");
    await connection.execute(
      `INSERT INTO \`galaxies\` (${columnSql}) VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE ${updates}`,
      batch.flat(),
    );
  }
}

async function seedGalaxy(connection) {
  const types = ["mining", "forge", "archive", "frontier"];
  const resources = ["Titanium", "Helium-3", "Crystals", "Dark matter"];
  const galaxies = [];
  const planets = [];

  for (let galaxyId = 1; galaxyId <= GALAXY_COUNT; galaxyId += 1) {
    const galaxyIndex = galaxyId - 1;
    const seed = Math.imul(galaxyId, 0x45d9f3b) >>> 0;
    const secondSeed = Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) >>> 0;
    const territory = (galaxyIndex * 37 + 613) % GALAXY_COUNT;
    const column = territory % 40;
    const row = Math.floor(territory / 40);
    galaxies.push([
      galaxyId,
      `${GALAXY_NAME_PREFIXES[seed % GALAXY_NAME_PREFIXES.length]} ${GALAXY_NAME_SUFFIXES[((seed >>> 8) ^ seed) % GALAXY_NAME_SUFFIXES.length]} ${String(galaxyId).padStart(4, "0")}`,
      column * 2.5 + 0.65 + (seed % 10000) / 10000 * 1.2,
      row * (100 / 30) + 0.6 + (secondSeed % 10000) / 10000 * 2.13,
      types[seed % types.length],
    ]);

    for (let planetIndex = 0; planetIndex < PLANETS_PER_GALAXY; planetIndex += 1) {
      const angle = planetIndex * 2.39996;
      const radius = 12 + ((planetIndex * 11) % 29);
      const worldIndex = galaxyIndex * PLANETS_PER_GALAXY + planetIndex;
      const tier = worldIndex % 7 === 0
        ? "hardcore"
        : worldIndex % 3 === 0
          ? "medium"
          : "safe";
      const oreSeed = galaxyId * 31 + planetIndex * 17;
      const oreReserve = oreSeed % 4 === 0
        ? 0
        : 25000 + (Math.floor(oreSeed / 64) % 975000);
      planets.push([
        worldIndex + 1,
        galaxyId,
        planetIndex + 1,
        `Planet ${String(planetIndex + 1).padStart(2, "0")}`,
        50 + Math.cos(angle) * radius,
        50 + Math.sin(angle) * radius * 0.72,
        types[worldIndex % types.length],
        resources[worldIndex % resources.length],
        oreReserve,
        (worldIndex % 5) + 1,
        tier,
        tier === "hardcore" ? "PvP" : tier === "medium" ? "PvE / PvP" : "PvE",
      ]);
    }
  }

  await upsertGalaxyRows(connection, galaxies);
  await insertSeedRows(
    connection,
    "planets",
    [
      "id",
      "galaxy_id",
      "planet_number",
      "name",
      "orbit_x",
      "orbit_y",
      "planet_type",
      "resource",
      "ore_reserve",
      "level",
      "tier",
      "activity",
    ],
    planets,
  );
}

// Initialize database schema if needed
export async function initializeDatabase() {
  try {
    const database = process.env.MYSQL_DATABASE;
    console.log("Connecting to MySQL...");
    console.log(`Using MySQL database '${database}'`);
    const connection = await pool.getConnection();

    try {
      // Create tables if they don't exist
      await connection.execute(`
        CREATE TABLE IF NOT EXISTS players (
          id VARCHAR(36) PRIMARY KEY,
          username VARCHAR(255) NOT NULL UNIQUE,
          passwordHash VARCHAR(255) NOT NULL,
          email VARCHAR(255),
          credits BIGINT DEFAULT 0,
          \`rank\` VARCHAR(100),
          level INT DEFAULT 1,
          guild VARCHAR(255),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS galaxies (
          id INT PRIMARY KEY,
          name VARCHAR(32) NOT NULL UNIQUE,
          map_x DOUBLE NOT NULL,
          map_y DOUBLE NOT NULL,
          star_type ENUM('mining', 'forge', 'archive', 'frontier') NOT NULL
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS planets (
          id INT PRIMARY KEY,
          galaxy_id INT NOT NULL,
          planet_number TINYINT NOT NULL,
          name VARCHAR(40) NOT NULL,
          orbit_x DOUBLE NOT NULL,
          orbit_y DOUBLE NOT NULL,
          planet_type ENUM('mining', 'forge', 'archive', 'frontier') NOT NULL,
          resource VARCHAR(32) NOT NULL,
          ore_reserve BIGINT UNSIGNED NOT NULL DEFAULT 0,
          level TINYINT UNSIGNED NOT NULL,
          tier ENUM('safe', 'medium', 'hardcore') NOT NULL,
          activity ENUM('PvE', 'PvP', 'PvE / PvP') NOT NULL,
          owner_player_id VARCHAR(36) NULL UNIQUE,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (galaxy_id) REFERENCES galaxies(id) ON DELETE CASCADE,
          FOREIGN KEY (owner_player_id) REFERENCES players(id) ON DELETE SET NULL,
          UNIQUE KEY unique_planet_per_galaxy (galaxy_id, planet_number),
          INDEX idx_available_planets (owner_player_id, id)
        )
      `);

      const [oreReserveColumns] = await connection.execute(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'planets'
           AND COLUMN_NAME = 'ore_reserve'
         LIMIT 1`,
      );
      if (oreReserveColumns.length === 0) {
        await connection.execute(
          "ALTER TABLE planets ADD COLUMN ore_reserve BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER resource",
        );
        await connection.execute(`
          UPDATE planets
          SET ore_reserve = CASE
            WHEN MOD(galaxy_id * 31 + (planet_number - 1) * 17, 4) = 0 THEN 0
            ELSE 25000 + MOD(FLOOR((galaxy_id * 31 + (planet_number - 1) * 17) / 64), 975000)
          END
        `);
      }

      await seedGalaxy(connection);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS player_stats (
          id INT AUTO_INCREMENT PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          attack INT DEFAULT 0,
          defense INT DEFAULT 0,
          shield INT DEFAULT 0,
          cargo INT DEFAULT 0,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
          UNIQUE KEY unique_player_stats (player_id)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS reports (
          id INT AUTO_INCREMENT PRIMARY KEY,
          player_id VARCHAR(36),
          report_type VARCHAR(100) NOT NULL,
          title VARCHAR(255) NOT NULL,
          description TEXT,
          status ENUM('pending', 'generated', 'sent', 'failed') DEFAULT 'pending',
          pdf_path VARCHAR(255),
          email_sent_at TIMESTAMP NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE SET NULL
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS combat_logs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          opponent_id VARCHAR(36),
          outcome VARCHAR(50),
          damage_dealt INT,
          damage_taken INT,
          event_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS economy_events (
          id INT AUTO_INCREMENT PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          resource_type VARCHAR(100),
          amount BIGINT,
          event_type VARCHAR(100),
          event_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS ship_classes (
          id INT AUTO_INCREMENT PRIMARY KEY,
          class_name VARCHAR(100) NOT NULL UNIQUE,
          base_attack INT DEFAULT 100,
          base_defense INT DEFAULT 80,
          base_shield INT DEFAULT 150,
          base_cargo INT DEFAULT 5000,
          base_hp INT DEFAULT 1000,
          build_cost BIGINT DEFAULT 50000,
          build_time_minutes INT DEFAULT 60,
          crew_capacity INT DEFAULT 50,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS ships (
          id VARCHAR(36) PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          class_id INT,
          name VARCHAR(255) NOT NULL,
          status ENUM('building', 'docked', 'idle', 'moving', 'combat', 'patrol', 'damaged') DEFAULT 'docked',
          location_x FLOAT DEFAULT 0,
          location_y FLOAT DEFAULT 0,
          location_name VARCHAR(255),
          mining_tool VARCHAR(32) NULL,
          hp INT DEFAULT 1000,
          hp_max INT DEFAULT 1000,
          shield INT DEFAULT 150,
          shield_max INT DEFAULT 150,
          attack INT DEFAULT 100,
          defense INT DEFAULT 80,
          cargo_capacity INT DEFAULT 5000,
          cargo_used INT DEFAULT 0,
          crew_count INT DEFAULT 50,
          armor_level INT DEFAULT 1,
          shielding_level INT DEFAULT 1,
          destination_x FLOAT,
          destination_y FLOAT,
          destination_name VARCHAR(255),
          travel_progress INT DEFAULT 0,
          travel_total_distance INT DEFAULT 0,
          current_target_ship_id VARCHAR(36),
          current_target_player_id VARCHAR(36),
          last_combat_time TIMESTAMP NULL,
          built_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (class_id) REFERENCES ship_classes(id),
          INDEX idx_player (player_id),
          INDEX idx_status (status),
          INDEX idx_build_due (status, built_at),
          INDEX idx_location (location_x, location_y)
        )
      `);
      const [miningToolColumns] = await connection.execute(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'ships'
           AND COLUMN_NAME = 'mining_tool'
         LIMIT 1`,
      );
      if (miningToolColumns.length === 0) {
        await connection.execute(
          "ALTER TABLE ships ADD COLUMN mining_tool VARCHAR(32) NULL AFTER location_name",
        );
      }
      await connection.execute(`
        CREATE TABLE IF NOT EXISTS ship_designs (
          id VARCHAR(36) PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          class_id INT NOT NULL,
          design_name VARCHAR(64) NOT NULL,
          size_level TINYINT UNSIGNED NOT NULL,
          engine_level TINYINT UNSIGNED NOT NULL,
          armor_level TINYINT UNSIGNED NOT NULL,
          weapon_level TINYINT UNSIGNED NOT NULL,
          cargo_level TINYINT UNSIGNED NOT NULL,
          length_m INT UNSIGNED NOT NULL,
          beam_m INT UNSIGNED NOT NULL,
          budget_points TINYINT UNSIGNED NOT NULL DEFAULT 30,
          points_used TINYINT UNSIGNED NOT NULL,
          hp_max INT UNSIGNED NOT NULL,
          shield_max INT UNSIGNED NOT NULL,
          attack INT UNSIGNED NOT NULL,
          defense INT UNSIGNED NOT NULL,
          cargo_capacity INT UNSIGNED NOT NULL,
          crew_capacity INT UNSIGNED NOT NULL,
          speed_rating INT UNSIGNED NOT NULL,
          build_cost BIGINT UNSIGNED NOT NULL,
          build_time_minutes INT UNSIGNED NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (class_id) REFERENCES ship_classes(id),
          INDEX idx_player_designs (player_id, updated_at)
        )
      `);
      await ensureColumn(connection, "ships", "design_id", "VARCHAR(36) NULL AFTER class_id");
      await ensureColumn(connection, "ships", "design_name", "VARCHAR(64) NULL AFTER design_id");
      await ensureColumn(connection, "ships", "design_length_m", "INT UNSIGNED NULL AFTER design_name");
      await ensureColumn(connection, "ships", "design_beam_m", "INT UNSIGNED NULL AFTER design_length_m");
      await ensureColumn(connection, "ships", "speed_rating", "INT UNSIGNED NOT NULL DEFAULT 10 AFTER defense");
      await ensureIndex(connection, "ships", "idx_ship_design", "design_id");

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS planet_mining (
          planet_id INT NOT NULL,
          player_id VARCHAR(36) NOT NULL,
          workers_available INT UNSIGNED NOT NULL DEFAULT 25,
          workers_assigned INT UNSIGNED NOT NULL DEFAULT 0,
          ore_mined BIGINT UNSIGNED NOT NULL DEFAULT 0,
          last_cycle_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
            ON UPDATE CURRENT_TIMESTAMP(3),
          PRIMARY KEY (planet_id, player_id),
          INDEX idx_planet_mining_player (player_id),
          FOREIGN KEY (planet_id) REFERENCES planets(id) ON DELETE CASCADE,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
        )
      `);
      const [planetMiningIndexes] = await connection.execute(
        `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'planet_mining'
         ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
      );
      const uniquePlayerIndex = planetMiningIndexes.find(
        ({ INDEX_NAME, NON_UNIQUE, COLUMN_NAME }) =>
          INDEX_NAME !== "PRIMARY" && Number(NON_UNIQUE) === 0 && COLUMN_NAME === "player_id",
      );
      if (uniquePlayerIndex) {
        await connection.execute(
          `ALTER TABLE planet_mining DROP INDEX \`${uniquePlayerIndex.INDEX_NAME}\``,
        );
      }
      const primaryMiningColumns = planetMiningIndexes
        .filter(({ INDEX_NAME }) => INDEX_NAME === "PRIMARY")
        .map(({ COLUMN_NAME }) => COLUMN_NAME);
      if (primaryMiningColumns.length === 1 && primaryMiningColumns[0] === "planet_id") {
        await connection.execute(
          "ALTER TABLE planet_mining DROP PRIMARY KEY, ADD PRIMARY KEY (planet_id, player_id)",
        );
      }
      await ensureIndex(
        connection,
        "planet_mining",
        "idx_planet_mining_player",
        "player_id",
      );
      await ensureIndex(connection, "planet_mining", "idx_planet_mining_player", "player_id");

      const [statusColumns] = await connection.execute(
        `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ships' AND COLUMN_NAME = 'status'`,
      );
      if (!statusColumns[0]?.COLUMN_TYPE.includes("'building'")) {
        await connection.execute(`
          ALTER TABLE ships
          MODIFY status ENUM('building', 'docked', 'idle', 'moving', 'combat', 'patrol', 'damaged')
          DEFAULT 'docked'
        `);
      }

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS fleets (
          id VARCHAR(36) PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          fleet_name VARCHAR(255) NOT NULL,
          formation ENUM('line', 'wedge', 'sphere', 'loose') DEFAULT 'line',
          total_attack INT DEFAULT 0,
          total_defense INT DEFAULT 0,
          total_shield INT DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
          UNIQUE KEY unique_player_fleet (player_id, fleet_name)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS fleet_ships (
          id INT AUTO_INCREMENT PRIMARY KEY,
          fleet_id VARCHAR(36) NOT NULL,
          ship_id VARCHAR(36) NOT NULL,
          fleet_position INT DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (fleet_id) REFERENCES fleets(id) ON DELETE CASCADE,
          FOREIGN KEY (ship_id) REFERENCES ships(id) ON DELETE CASCADE,
          UNIQUE KEY unique_fleet_ship (fleet_id, ship_id)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS fleet_movements (
          id INT AUTO_INCREMENT PRIMARY KEY,
          player_id VARCHAR(36) NOT NULL,
          fleet_id VARCHAR(36),
          ship_id VARCHAR(36),
          destination_x FLOAT,
          destination_y FLOAT,
          destination_name VARCHAR(255),
          distance INT,
          speed INT DEFAULT 10,
          estimated_arrival TIMESTAMP,
          status ENUM('queued', 'moving', 'arrived', 'cancelled') DEFAULT 'queued',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (fleet_id) REFERENCES fleets(id) ON DELETE SET NULL,
          FOREIGN KEY (ship_id) REFERENCES ships(id) ON DELETE SET NULL,
          INDEX idx_movement_due (status, estimated_arrival)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS nearby_players (
          id INT AUTO_INCREMENT PRIMARY KEY,
          scanner_player_id VARCHAR(36) NOT NULL,
          detected_player_id VARCHAR(36) NOT NULL,
          detected_player_name VARCHAR(255),
          distance FLOAT,
          ship_count INT,
          threat_level ENUM('low', 'medium', 'high', 'extreme') DEFAULT 'medium',
          last_detected TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (scanner_player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (detected_player_id) REFERENCES players(id) ON DELETE CASCADE,
          INDEX idx_scanner (scanner_player_id),
          UNIQUE KEY unique_detection (scanner_player_id, detected_player_id)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS pvp_engagements (
          id INT AUTO_INCREMENT PRIMARY KEY,
          attacker_player_id VARCHAR(36) NOT NULL,
          attacker_fleet_id VARCHAR(36),
          defender_player_id VARCHAR(36) NOT NULL,
          defender_fleet_id VARCHAR(36),
          status ENUM('initiated', 'active', 'attacker_won', 'defender_won', 'mutual_retreat') DEFAULT 'active',
          battle_start TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          battle_end TIMESTAMP NULL,
          attacker_ships_remaining INT,
          defender_ships_remaining INT,
          attacker_casualties INT,
          defender_casualties INT,
          attacker_rewards BIGINT DEFAULT 0,
          defender_rewards BIGINT DEFAULT 0,
          battle_log TEXT,
          FOREIGN KEY (attacker_player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (defender_player_id) REFERENCES players(id) ON DELETE CASCADE,
          FOREIGN KEY (attacker_fleet_id) REFERENCES fleets(id) ON DELETE SET NULL,
          FOREIGN KEY (defender_fleet_id) REFERENCES fleets(id) ON DELETE SET NULL,
          INDEX idx_players (attacker_player_id, defender_player_id)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS ship_upgrades (
          id INT AUTO_INCREMENT PRIMARY KEY,
          ship_id VARCHAR(36) NOT NULL,
          upgrade_type ENUM('armor', 'shield', 'engine', 'weapons', 'cargo') DEFAULT 'armor',
          upgrade_level INT DEFAULT 1,
          cost_credits BIGINT,
          installation_complete TIMESTAMP,
          FOREIGN KEY (ship_id) REFERENCES ships(id) ON DELETE CASCADE
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS market_prices (
          resource VARCHAR(100) PRIMARY KEY,
          price DECIMAL(12, 2) NOT NULL,
          change_amount DECIMAL(12, 2) NOT NULL DEFAULT 0,
          supply VARCHAR(20) NOT NULL,
          updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
            ON UPDATE CURRENT_TIMESTAMP(3)
        )
      `);

      await connection.execute(`
        CREATE TABLE IF NOT EXISTS game_clock (
          id TINYINT PRIMARY KEY,
          last_tick_at DATETIME(3) NOT NULL,
          game_time_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          last_market_tick_at DATETIME(3) NOT NULL
        )
      `);
      const [gameClockColumns] = await connection.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'game_clock'
           AND COLUMN_NAME = 'game_time_at'`,
      );
      if (gameClockColumns.length === 0) {
        await connection.execute(`
          ALTER TABLE game_clock
          ADD COLUMN game_time_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
          AFTER last_tick_at
        `);
      }
      await connection.execute(`
        INSERT IGNORE INTO game_clock
          (id, last_tick_at, game_time_at, last_market_tick_at)
        VALUES (1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
      `);
      await connection.execute(`
        INSERT IGNORE INTO market_prices (resource, price, change_amount, supply)
        VALUES
          ('Titanium Ore', 42.50, 1.20, 'Medium'),
          ('Drinking Water', 3.10, -0.40, 'High'),
          ('Antimatter', 980.00, 6.80, 'Low'),
          ('Fine Rations', 12.40, 0.20, 'Medium'),
          ('Exosuit', 210.00, -2.10, 'Low'),
          ('Workwear', 18.70, 0.60, 'High')
      `);

      await ensureIndex(connection, "ships", "idx_build_due", "status, built_at");
      await ensureIndex(
        connection,
        "fleet_movements",
        "idx_movement_due",
        "status, estimated_arrival",
      );

      // Seed ship classes
      await connection.execute(`
        INSERT IGNORE INTO ship_classes (class_name, base_attack, base_defense, base_shield, base_cargo, base_hp, build_cost, build_time_minutes, crew_capacity)
        VALUES
        ('Fighter', 120, 60, 80, 1000, 500, 25000, 30, 20),
        ('Frigate', 100, 80, 150, 5000, 1000, 50000, 60, 25),
        ('Destroyer', 200, 100, 150, 3000, 1200, 60000, 90, 60),
        ('Cruiser', 150, 120, 200, 5000, 1500, 80000, 120, 80),
        ('Battleship', 300, 180, 400, 8000, 2500, 150000, 240, 150),
        ('Carrier', 80, 140, 300, 15000, 1800, 200000, 300, 200),
        ('Scout', 60, 40, 60, 2000, 300, 15000, 20, 10),
        ('Interceptor', 140, 70, 100, 1500, 600, 35000, 45, 25),
        ('Dreadnought', 400, 220, 500, 12000, 3500, 300000, 480, 250)
      `);

      console.log("Database schema initialized successfully");
      console.log("Ship classes and market prices verified");
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("❌ Error initializing database:", error.message);
    throw error;
  }
}

// Helper function to execute queries
export async function executeQuery(sql, values = []) {
  const connection = await pool.getConnection();
  try {
    const [results] = await connection.execute(sql, values);
    return results;
  } finally {
    connection.release();
  }
}

export async function withTransaction(operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error("Failed to roll back MySQL transaction:", rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }
}

export { pool };
