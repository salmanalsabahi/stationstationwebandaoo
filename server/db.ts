import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync as SqliteDatabaseSync } from 'node:sqlite';
import path from 'node:path';
import mysql from 'mysql2/promise';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { isFcmConfigured, sendFcmToTokens } from './fcm.ts';

interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
}

function resolveMysqlConfig(): MysqlConfig | null {
  const urlRaw = process.env.DATABASE_URL?.trim();
  if (urlRaw && /^mysql2?:\/\//i.test(urlRaw)) {
    const parsed = new URL(urlRaw);
    const database = parsed.pathname.replace(/^\//, '').trim();
    if (parsed.hostname && database) {
      return {
        host: parsed.hostname,
        port: Number(parsed.port || 3306),
        user: decodeURIComponent(parsed.username || 'root'),
        password: decodeURIComponent(parsed.password || ''),
        database,
        ssl: parsed.searchParams.get('ssl') === 'true' || process.env.DB_SSL === 'true',
      };
    }
  }

  const host = (process.env.DB_HOST || process.env.MYSQL_HOST || process.env.MYSQLHOST || '').trim();
  const database = (process.env.DB_NAME || process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || '').trim();
  const user = (process.env.DB_USER || process.env.MYSQL_USER || process.env.MYSQLUSER || '').trim();
  const password = process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? process.env.MYSQLPASSWORD ?? '';
  const port = Number(process.env.DB_PORT || process.env.MYSQL_PORT || process.env.MYSQLPORT || 3306);

  if (host && database && user) {
    return {
      host,
      port: Number.isFinite(port) && port > 0 ? port : 3306,
      user,
      password,
      database,
      ssl: process.env.DB_SSL === 'true',
    };
  }

  return null;
}

const mysqlConfig = resolveMysqlConfig();
export const isMysql = Boolean(mysqlConfig);

let sqliteDb: SqliteDatabaseSync | null = null;
let mysqlPool: Pool | null = null;

async function ensureSqliteOpened(): Promise<SqliteDatabaseSync> {
  if (!sqliteDb) {
    const { DatabaseSync } = await import('node:sqlite');
    const dbPath = path.resolve(process.cwd(), 'dawrak.db');
    sqliteDb = new DatabaseSync(dbPath);
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA foreign_keys = ON;');
    sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  }
  return sqliteDb;
}

interface TxStore {
  mysqlConn?: PoolConnection;
  sqliteInTx?: boolean;
}

const txStorage = new AsyncLocalStorage<TxStore>();
let sqliteTxTail: Promise<void> = Promise.resolve();

export function dbInfo(): { engine: 'mysql' | 'sqlite'; host?: string; database?: string } {
  if (mysqlConfig) {
    return { engine: 'mysql', host: mysqlConfig.host, database: mysqlConfig.database };
  }
  return { engine: 'sqlite', database: 'dawrak.db' };
}

export async function dbGet<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
  if (isMysql) {
    const store = txStorage.getStore();
    const executor = store?.mysqlConn ?? mysqlPool!;
    const [rows] = await executor.execute<RowDataPacket[]>(sql, params as never[]);
    return (rows[0] as T | undefined) ?? undefined;
  }
  const db = await ensureSqliteOpened();
  return db.prepare(sql).get(...(params as never[])) as T | undefined;
}

export async function dbAll<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
  if (isMysql) {
    const store = txStorage.getStore();
    const executor = store?.mysqlConn ?? mysqlPool!;
    const [rows] = await executor.execute<RowDataPacket[]>(sql, params as never[]);
    return rows as T[];
  }
  const db = await ensureSqliteOpened();
  return db.prepare(sql).all(...(params as never[])) as T[];
}

export async function dbRun(sql: string, ...params: unknown[]): Promise<{ lastInsertRowid: number; changes: number }> {
  if (isMysql) {
    const store = txStorage.getStore();
    const executor = store?.mysqlConn ?? mysqlPool!;
    const [res] = await executor.execute<ResultSetHeader>(sql, params as never[]);
    return {
      lastInsertRowid: Number(res.insertId || 0),
      changes: Number(res.affectedRows || 0),
    };
  }
  const db = await ensureSqliteOpened();
  const res = db.prepare(sql).run(...(params as never[]));
  return {
    lastInsertRowid: Number(res.lastInsertRowid || 0),
    changes: Number(res.changes || 0),
  };
}

export async function runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
  const existing = txStorage.getStore();
  if (existing) {
    return fn();
  }

  if (isMysql) {
    const conn = await mysqlPool!.getConnection();
    await conn.beginTransaction();
    try {
      const result = await txStorage.run({ mysqlConn: conn }, fn);
      await conn.commit();
      return result;
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // ignore rollback failure
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  const prev = sqliteTxTail;
  let release!: () => void;
  sqliteTxTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;

  const db = await ensureSqliteOpened();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = await txStorage.run({ sqliteInTx: true }, fn);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    release();
  }
}

export async function initDatabase(): Promise<void> {
  if (isMysql && mysqlConfig) {
    await initMysqlDatabase(mysqlConfig);
  } else {
    await initSqliteDatabase();
  }

  await seedDefaultSettings();
  await seedDefaultStations();
}

async function initSqliteDatabase(): Promise<void> {
  const db = await ensureSqliteOpened();
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('driver', 'station_staff', 'station_manager', 'admin', 'support')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'restricted', 'suspended')),
      restricted_until TEXT,
      no_show_count INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('car', 'motorcycle')),
      plate_number TEXT NOT NULL UNIQUE,
      fuel_type TEXT NOT NULL CHECK (fuel_type IN ('petrol', 'diesel')),
      priority_flag INTEGER NOT NULL DEFAULT 0,
      cooldown_until TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT,
      name TEXT NOT NULL,
      governorate TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL,
      area TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      pumps_car INTEGER NOT NULL DEFAULT 2,
      pumps_motorcycle INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS station_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      staff_role TEXT NOT NULL CHECK (staff_role IN ('staff', 'manager')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(station_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS fuel_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      fuel_type TEXT NOT NULL CHECK (fuel_type IN ('petrol', 'diesel')),
      total_liters INTEGER NOT NULL,
      remaining_liters INTEGER NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'closed', 'paused', 'emergency_stopped')),
      car_share_percent INTEGER NOT NULL DEFAULT 75,
      max_liters_car INTEGER NOT NULL DEFAULT 40,
      max_liters_motorcycle INTEGER NOT NULL DEFAULT 12,
      pumps_car INTEGER NOT NULL DEFAULT 2,
      pumps_motorcycle INTEGER NOT NULL DEFAULT 1,
      avg_minutes_car INTEGER NOT NULL DEFAULT 3,
      avg_minutes_motorcycle INTEGER NOT NULL DEFAULT 2,
      batch_duration_minutes INTEGER NOT NULL DEFAULT 15,
      safety_cap_per_batch INTEGER NOT NULL DEFAULT 12,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      allocation_id INTEGER NOT NULL REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('car', 'motorcycle')),
      batch_number INTEGER NOT NULL,
      scheduled_at TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      booked_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open_for_booking' CHECK (status IN ('scheduled', 'open_for_booking', 'full', 'called', 'receiving', 'closed', 'frozen')),
      called_at TEXT,
      grace_ends_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_batches_lookup ON batches(allocation_id, vehicle_type, scheduled_at);

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
      station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      allocation_id INTEGER NOT NULL REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
      queue_number INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('waiting', 'waitlisted', 'called', 'arrived', 'completed', 'no_show', 'cancelled', 'expired')),
      qr_token TEXT NOT NULL UNIQUE,
      manual_code TEXT NOT NULL,
      qr_signature TEXT NOT NULL,
      called_at TEXT,
      arrived_at TEXT,
      completed_at TEXT,
      cancel_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_batch_status ON bookings(batch_id, status);
    CREATE INDEX IF NOT EXISTS idx_bookings_vehicle ON bookings(vehicle_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_vehicle_booking
      ON bookings(vehicle_id)
      WHERE status IN ('waiting', 'waitlisted', 'called', 'arrived');
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_user_booking
      ON bookings(user_id)
      WHERE status IN ('waiting', 'waitlisted', 'called', 'arrived');

    CREATE TABLE IF NOT EXISTS fueling_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
      allocation_id INTEGER NOT NULL REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      station_id INTEGER NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      station_staff_id INTEGER NOT NULL REFERENCES users(id),
      plate_number TEXT NOT NULL,
      liters REAL NOT NULL,
      fueled_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_manual_exception INTEGER NOT NULL DEFAULT 0,
      exception_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS waitlist_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
      allocation_id INTEGER NOT NULL REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      vehicle_type TEXT NOT NULL CHECK (vehicle_type IN ('car', 'motorcycle')),
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'promoted', 'cancelled', 'expired')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      related_booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      station_id INTEGER REFERENCES stations(id) ON DELETE SET NULL,
      booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved')),
      reply TEXT,
      replied_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      \`key\` TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      label TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      \`key\` TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      audience TEXT NOT NULL DEFAULT 'all',
      severity TEXT NOT NULL DEFAULT 'info',
      active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_device_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT 'android',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  ensureSqliteColumn('users', 'last_login_at', 'TEXT');
  ensureSqliteColumn('stations', 'code', 'TEXT');
  ensureSqliteColumn('stations', 'governorate', "TEXT NOT NULL DEFAULT ''");
  ensureSqliteColumn('stations', 'phone', "TEXT NOT NULL DEFAULT ''");
  ensureSqliteColumn('stations', 'pumps_car', 'INTEGER NOT NULL DEFAULT 2');
  ensureSqliteColumn('stations', 'pumps_motorcycle', 'INTEGER NOT NULL DEFAULT 1');
  ensureSqliteColumn('fuel_allocations', 'emergency_percent', 'REAL NOT NULL DEFAULT 5');
  ensureSqliteColumn('fuel_allocations', 'emergency_reserve_liters', 'REAL NOT NULL DEFAULT 0');
  ensureSqliteColumn('fuel_allocations', 'emergency_used_liters', 'REAL NOT NULL DEFAULT 0');
  ensureSqliteColumn('bookings', 'is_emergency_priority', 'INTEGER NOT NULL DEFAULT 0');
  ensureSqliteColumn('fueling_records', 'is_emergency_priority', 'INTEGER NOT NULL DEFAULT 0');
}

function ensureSqliteColumn(table: string, column: string, definition: string): void {
  const cols = sqliteDb!.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    sqliteDb!.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function initMysqlDatabase(cfg: MysqlConfig): Promise<void> {
  // Attempt automatic database creation if the MySQL user has permission (e.g. VPS / root)
  // On Hostinger shared hosting where DB is created via hPanel, ignore privilege errors and connect directly.
  try {
    const bootstrapConn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
      charset: 'utf8mb4',
    });
    const safeDb = cfg.database.replace(/`/g, '');
    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await bootstrapConn.end();
  } catch {
    // Database already created via Hostinger hPanel or user lacks CREATE DATABASE privilege
  }

  mysqlPool = mysql.createPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    waitForConnections: true,
    connectionLimit: 15,
    queueLimit: 0,
    charset: 'utf8mb4',
    decimalNumbers: true,
  });

  const ddlStatements: string[] = [
    `CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(191) NOT NULL,
      phone VARCHAR(32) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      restricted_until VARCHAR(40) NULL,
      no_show_count INT NOT NULL DEFAULT 0,
      last_login_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS sessions (
      token VARCHAR(128) PRIMARY KEY,
      user_id INT NOT NULL,
      expires_at VARCHAR(40) NOT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS vehicles (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      type VARCHAR(32) NOT NULL,
      plate_number VARCHAR(64) NOT NULL UNIQUE,
      fuel_type VARCHAR(32) NOT NULL,
      priority_flag TINYINT NOT NULL DEFAULT 0,
      cooldown_until VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_vehicles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS stations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NULL,
      name VARCHAR(191) NOT NULL,
      governorate VARCHAR(120) NOT NULL DEFAULT '',
      city VARCHAR(120) NOT NULL,
      area VARCHAR(120) NOT NULL,
      address VARCHAR(255) NOT NULL,
      phone VARCHAR(32) NOT NULL DEFAULT '',
      pumps_car INT NOT NULL DEFAULT 2,
      pumps_motorcycle INT NOT NULL DEFAULT 1,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      approved_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS station_staff (
      id INT AUTO_INCREMENT PRIMARY KEY,
      station_id INT NOT NULL,
      user_id INT NOT NULL,
      staff_role VARCHAR(32) NOT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      UNIQUE KEY uq_station_staff (station_id, user_id),
      CONSTRAINT fk_staff_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
      CONSTRAINT fk_staff_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS fuel_allocations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      station_id INT NOT NULL,
      fuel_type VARCHAR(32) NOT NULL,
      total_liters INT NOT NULL,
      remaining_liters DOUBLE NOT NULL,
      starts_at VARCHAR(40) NOT NULL,
      ends_at VARCHAR(40) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      car_share_percent INT NOT NULL DEFAULT 75,
      max_liters_car INT NOT NULL DEFAULT 40,
      max_liters_motorcycle INT NOT NULL DEFAULT 12,
      pumps_car INT NOT NULL DEFAULT 2,
      pumps_motorcycle INT NOT NULL DEFAULT 1,
      avg_minutes_car INT NOT NULL DEFAULT 3,
      avg_minutes_motorcycle INT NOT NULL DEFAULT 2,
      batch_duration_minutes INT NOT NULL DEFAULT 15,
      safety_cap_per_batch INT NOT NULL DEFAULT 12,
      emergency_percent DOUBLE NOT NULL DEFAULT 5,
      emergency_reserve_liters DOUBLE NOT NULL DEFAULT 0,
      emergency_used_liters DOUBLE NOT NULL DEFAULT 0,
      created_by INT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_alloc_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
      CONSTRAINT fk_alloc_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS batches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      allocation_id INT NOT NULL,
      vehicle_type VARCHAR(32) NOT NULL,
      batch_number INT NOT NULL,
      scheduled_at VARCHAR(40) NOT NULL,
      capacity INT NOT NULL,
      booked_count INT NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'open_for_booking',
      called_at VARCHAR(40) NULL,
      grace_ends_at VARCHAR(40) NULL,
      INDEX idx_batches_lookup (allocation_id, vehicle_type, scheduled_at),
      CONSTRAINT fk_batches_alloc FOREIGN KEY (allocation_id) REFERENCES fuel_allocations(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS bookings (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      vehicle_id INT NOT NULL,
      station_id INT NOT NULL,
      allocation_id INT NOT NULL,
      batch_id INT NULL,
      queue_number INT NOT NULL,
      status VARCHAR(32) NOT NULL,
      qr_token VARCHAR(64) NOT NULL UNIQUE,
      manual_code VARCHAR(32) NOT NULL,
      qr_signature VARCHAR(64) NOT NULL,
      is_emergency_priority TINYINT NOT NULL DEFAULT 0,
      called_at VARCHAR(40) NULL,
      arrived_at VARCHAR(40) NULL,
      completed_at VARCHAR(40) NULL,
      cancel_reason VARCHAR(255) NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      active_vehicle_lock INT GENERATED ALWAYS AS (
        CASE WHEN status IN ('waiting', 'waitlisted', 'called', 'arrived') THEN vehicle_id ELSE NULL END
      ) STORED,
      active_user_lock INT GENERATED ALWAYS AS (
        CASE WHEN status IN ('waiting', 'waitlisted', 'called', 'arrived') THEN user_id ELSE NULL END
      ) STORED,
      INDEX idx_bookings_batch_status (batch_id, status),
      INDEX idx_bookings_vehicle (vehicle_id, status),
      UNIQUE KEY idx_unique_active_vehicle_booking (active_vehicle_lock),
      UNIQUE KEY idx_unique_active_user_booking (active_user_lock),
      CONSTRAINT fk_bk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_bk_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
      CONSTRAINT fk_bk_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
      CONSTRAINT fk_bk_alloc FOREIGN KEY (allocation_id) REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      CONSTRAINT fk_bk_batch FOREIGN KEY (batch_id) REFERENCES batches(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS fueling_records (
      id INT AUTO_INCREMENT PRIMARY KEY,
      booking_id INT NULL UNIQUE,
      allocation_id INT NOT NULL,
      station_id INT NOT NULL,
      station_staff_id INT NOT NULL,
      plate_number VARCHAR(64) NOT NULL,
      liters DOUBLE NOT NULL,
      fueled_at VARCHAR(40) NOT NULL DEFAULT '',
      is_manual_exception TINYINT NOT NULL DEFAULT 0,
      exception_reason VARCHAR(255) NULL,
      is_emergency_priority TINYINT NOT NULL DEFAULT 0,
      CONSTRAINT fk_fr_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      CONSTRAINT fk_fr_alloc FOREIGN KEY (allocation_id) REFERENCES fuel_allocations(id) ON DELETE CASCADE,
      CONSTRAINT fk_fr_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE CASCADE,
      CONSTRAINT fk_fr_staff FOREIGN KEY (station_staff_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS waitlist_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      booking_id INT NOT NULL UNIQUE,
      allocation_id INT NOT NULL,
      vehicle_type VARCHAR(32) NOT NULL,
      position INT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_wl_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      CONSTRAINT fk_wl_alloc FOREIGN KEY (allocation_id) REFERENCES fuel_allocations(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      type VARCHAR(64) NOT NULL,
      title VARCHAR(191) NOT NULL,
      body TEXT NOT NULL,
      related_booking_id INT NULL,
      read_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_notif_bk FOREIGN KEY (related_booking_id) REFERENCES bookings(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS complaints (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      station_id INT NULL,
      booking_id INT NULL,
      message TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      reply TEXT NULL,
      replied_by INT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT '',
      updated_at VARCHAR(40) NOT NULL DEFAULT '',
      CONSTRAINT fk_comp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_comp_station FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE SET NULL,
      CONSTRAINT fk_comp_bk FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
      CONSTRAINT fk_comp_replier FOREIGN KEY (replied_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      actor_id INT NULL,
      actor_name VARCHAR(191) NOT NULL,
      actor_role VARCHAR(64) NOT NULL,
      action VARCHAR(64) NOT NULL,
      entity VARCHAR(64) NOT NULL,
      entity_id INT NULL,
      details TEXT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS settings (
      \`key\` VARCHAR(100) PRIMARY KEY,
      value VARCHAR(255) NOT NULL,
      label VARCHAR(255) NOT NULL,
      updated_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS idempotency_keys (
      id INT AUTO_INCREMENT PRIMARY KEY,
      \`key\` VARCHAR(128) NOT NULL UNIQUE,
      user_id INT NOT NULL,
      endpoint VARCHAR(191) NOT NULL,
      response_status INT NOT NULL,
      response_body MEDIUMTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS broadcasts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(191) NOT NULL,
      message TEXT NOT NULL,
      audience VARCHAR(32) NOT NULL DEFAULT 'all',
      severity VARCHAR(32) NOT NULL DEFAULT 'info',
      active TINYINT NOT NULL DEFAULT 1,
      created_by INT NULL,
      created_at VARCHAR(40) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS user_device_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token VARCHAR(300) NOT NULL UNIQUE,
      platform VARCHAR(32) NOT NULL DEFAULT 'android',
      updated_at VARCHAR(40) NOT NULL DEFAULT '',
      INDEX idx_device_tokens_user (user_id),
      CONSTRAINT fk_device_token_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];

  for (const ddl of ddlStatements) {
    await mysqlPool.query(ddl);
  }

  await ensureMysqlColumn('users', 'last_login_at', 'VARCHAR(40) NULL');
  await ensureMysqlColumn('stations', 'code', 'VARCHAR(32) NULL');
  await ensureMysqlColumn('stations', 'governorate', "VARCHAR(120) NOT NULL DEFAULT ''");
  await ensureMysqlColumn('stations', 'phone', "VARCHAR(32) NOT NULL DEFAULT ''");
  await ensureMysqlColumn('stations', 'pumps_car', 'INT NOT NULL DEFAULT 2');
  await ensureMysqlColumn('stations', 'pumps_motorcycle', 'INT NOT NULL DEFAULT 1');
  await ensureMysqlColumn('fuel_allocations', 'emergency_percent', 'DOUBLE NOT NULL DEFAULT 5');
  await ensureMysqlColumn('fuel_allocations', 'emergency_reserve_liters', 'DOUBLE NOT NULL DEFAULT 0');
  await ensureMysqlColumn('fuel_allocations', 'emergency_used_liters', 'DOUBLE NOT NULL DEFAULT 0');
  await ensureMysqlColumn('bookings', 'is_emergency_priority', 'TINYINT NOT NULL DEFAULT 0');
  await ensureMysqlColumn('fueling_records', 'is_emergency_priority', 'TINYINT NOT NULL DEFAULT 0');

  console.log(`MySQL connected & schema verified on ${cfg.host}:${cfg.port}/${cfg.database}`);
}

async function ensureMysqlColumn(table: string, column: string, definition: string): Promise<void> {
  const row = await dbGet<{ cnt: number }>(
    `SELECT COUNT(*) as cnt FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    table,
    column
  );
  if (!row || Number(row.cnt) === 0) {
    await mysqlPool!.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

async function seedDefaultSettings(): Promise<void> {
  const defaults: Array<[string, string, string]> = [
    ['batch_duration_minutes', '15', 'مدة الدفعة الزمنية (بالدقائق)'],
    ['grace_period_minutes', '20', 'مدة السماح للوصول بعد النداء (بالدقائق)'],
    ['cooldown_hours', '72', 'فترة المنع بعد التعبئة (بالساعات)'],
    ['max_liters_car', '40', 'الحد الأقصى لتعبئة السيارة (باللتر)'],
    ['max_liters_motorcycle', '12', 'الحد الأقصى لتعبئة الدراجة النارية (باللتر)'],
    ['default_car_share_percent', '75', 'نسبة حصة السيارات الافتراضية (%)'],
    ['emergency_priority_percent', '5', 'سقف أولوية الطوارئ الموثقة (%)'],
    ['waitlist_enabled', '1', 'تفعيل قائمة الانتظار عند امتلاء الدفعات (1/0)'],
    ['waitlist_max', '40', 'الحد الأقصى لقائمة الانتظار لكل حصة'],
    ['no_show_limit', '3', 'عدد مرات الغياب قبل التقييد المؤقت'],
    ['app_google_play_url', '', 'رابط تطبيق الأندرويد على Google Play'],
    ['app_app_store_url', '', 'رابط تطبيق الآيفون على App Store'],
    ['app_apk_url', '', 'رابط ملف التحميل المباشر APK'],
    ['app_huawei_url', '', 'رابط متجر Huawei AppGallery'],
    ['app_latest_version', '1.0.0', 'أحدث رقم إصدار لتطبيق الجوال'],
    ['app_latest_build', '1', 'أحدث رقم بناء (Build Number) لتطبيق الجوال'],
    ['app_force_update', '0', 'تحديث إجباري داخل تطبيق فلاتر (1/0)'],
    ['app_release_notes', '', 'ملاحظات ومزايا التحديث الجديد'],
    ['app_web_banner_enabled', '1', 'إظهار شريط تنزيل التطبيق لزوار موقع الويب (1/0)'],
    ['app_policy_terms', '', 'السياسة والشروط العامة لاستخدام تطبيق شركة النفط اليمنية'],
    ['company_name', 'شركة النفط اليمنية', 'اسم الشركة الرسمي الظاهر في التطبيق واللوحة'],
    ['company_tagline', 'رقابة الوقود وإدارة النظام', 'الوصف المختصر للشركة'],
    ['company_support_phone', '', 'رقم التواصل والدعم الرسمي للشركة'],
    ['company_address', '', 'عنوان المقر الرئيسي للشركة'],
  ];

  const nowIso = new Date().toISOString();
  const sql = isMysql
    ? `INSERT IGNORE INTO settings (\`key\`, value, label, updated_at) VALUES (?, ?, ?, ?)`
    : `INSERT OR IGNORE INTO settings (\`key\`, value, label, updated_at) VALUES (?, ?, ?, ?)`;

  for (const [k, v, l] of defaults) {
    await dbRun(sql, k, v, l, nowIso);
  }
}

async function seedDefaultStations(): Promise<void> {
  const countRow = await dbGet<{ cnt: number }>('SELECT COUNT(*) as cnt FROM stations');
  if (!countRow || Number(countRow.cnt) === 0) {
    const nowIso = new Date().toISOString();
    const insertSql = `
      INSERT INTO stations (code, name, governorate, city, area, address, phone, pumps_car, pumps_motorcycle, status, approved_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `;
    await dbRun(insertSql, 'ST-01', 'محطة الحصبة النموذجية', 'أمانة العاصمة', 'صنعاء', 'الحصبة', 'شارع التلفزيون - جوار جولة الحصبة', '770100101', 3, 1, nowIso, nowIso);
    await dbRun(insertSql, 'ST-02', 'محطة المنصورة المركزية', 'عدن', 'عدن', 'المنصورة', 'الشارع الرئيسي - جولة كالتكس', '770100102', 4, 2, nowIso, nowIso);
    await dbRun(insertSql, 'ST-03', 'محطة جمال للوقود', 'تعز', 'تعز', 'المدينة', 'شارع جمال - تقاطع التحرير', '770100103', 2, 1, nowIso, nowIso);
  } else {
    // Backfill station codes for pre-existing stations missing a code
    const missingCode = await dbAll<{ id: number }>(`SELECT id FROM stations WHERE code IS NULL OR code = ''`);
    for (const s of missingCode) {
      await dbRun(`UPDATE stations SET code = ? WHERE id = ?`, `ST-${String(s.id).padStart(2, '0')}`, s.id);
    }
  }
}

export async function getSettingNumber(key: string, fallback: number): Promise<number> {
  const row = await dbGet<{ value: string }>('SELECT value FROM settings WHERE `key` = ?', key);
  if (!row) return fallback;
  const parsed = Number(row.value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export async function getSettingString(key: string, fallback = ''): Promise<string> {
  const row = await dbGet<{ value: string }>('SELECT value FROM settings WHERE `key` = ?', key);
  return row ? String(row.value ?? fallback) : fallback;
}

export async function upsertSetting(key: string, value: string, label: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = await dbGet<{ value: string }>('SELECT value FROM settings WHERE `key` = ?', key);
  if (existing) {
    await dbRun('UPDATE settings SET value = ?, updated_at = ? WHERE `key` = ?', value, nowIso, key);
  } else {
    await dbRun(
      'INSERT INTO settings (`key`, value, label, updated_at) VALUES (?, ?, ?, ?)',
      key,
      value,
      label,
      nowIso
    );
  }
}

export async function writeAuditLog(params: {
  actorId: number | null;
  actorName: string;
  actorRole: string;
  action: string;
  entity: string;
  entityId?: number | null;
  details?: string;
}): Promise<void> {
  await dbRun(
    `INSERT INTO audit_logs (actor_id, actor_name, actor_role, action, entity, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params.actorId,
    params.actorName,
    params.actorRole,
    params.action,
    params.entity,
    params.entityId ?? null,
    params.details ?? null,
    new Date().toISOString()
  );
}

export async function createNotification(params: {
  userId: number;
  type: string;
  title: string;
  body: string;
  relatedBookingId?: number | null;
}): Promise<void> {
  await dbRun(
    `INSERT INTO notifications (user_id, type, title, body, related_booking_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    params.userId,
    params.type,
    params.title,
    params.body,
    params.relatedBookingId ?? null,
    new Date().toISOString()
  );

  if (isFcmConfigured()) {
    void (async () => {
      try {
        const rows = await dbAll<{ token: string }>(
          `SELECT token FROM user_device_tokens WHERE user_id = ?`,
          params.userId
        );
        const tokens = rows.map((r) => r.token).filter(Boolean);
        if (tokens.length === 0) return;

        await sendFcmToTokens({
          tokens,
          title: params.title,
          body: params.body,
          data: {
            type: params.type,
            bookingId: params.relatedBookingId ? String(params.relatedBookingId) : '',
          },
          onDeadToken: async (deadToken) => {
            await dbRun(`DELETE FROM user_device_tokens WHERE token = ?`, deadToken);
          },
        });
      } catch {
        // Non-blocking push notification dispatch
      }
    })();
  }
}
