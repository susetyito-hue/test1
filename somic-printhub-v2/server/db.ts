import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import Database from 'better-sqlite3';
import { DEFAULT_BIAYA } from './calculations.ts';

export type DbDriver = 'mysql' | 'sqlite';

export interface RunResult {
  insertId: number;
  affectedRows: number;
}

export interface DbClient {
  driver: DbDriver;
  label: string;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<RunResult>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const MYSQL_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_users (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(60) NOT NULL,
    nama VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('admin', 'viewer') NOT NULL DEFAULT 'viewer',
    aktif TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_app_users_username (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS departments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    nama VARCHAR(120) NOT NULL,
    keterangan VARCHAR(255) NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_departments_nama (nama)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS employees (
    user_id VARCHAR(64) NOT NULL,
    nama VARCHAR(160) NOT NULL,
    department_id INT UNSIGNED NULL,
    aktif TINYINT(1) NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id),
    KEY idx_employees_dept (department_id),
    CONSTRAINT fk_employees_department FOREIGN KEY (department_id) REFERENCES departments (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS printers (
    kode VARCHAR(16) NOT NULL,
    model VARCHAR(160) NOT NULL,
    equipment VARCHAR(100) NULL DEFAULT '',
    serial VARCHAR(100) NULL DEFAULT '',
    lokasi VARCHAR(160) NULL DEFAULT '',
    urutan INT NOT NULL DEFAULT 0,
    aktif TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (kode)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS import_history (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    jenis ENUM('log', 'department', 'billing') NOT NULL,
    nama_file VARCHAR(255) NOT NULL,
    tahun SMALLINT UNSIGNED NULL,
    bulan TINYINT UNSIGNED NULL,
    jumlah_baru INT NOT NULL DEFAULT 0,
    jumlah_update INT NOT NULL DEFAULT 0,
    jumlah_lewat INT NOT NULL DEFAULT 0,
    catatan TEXT NULL,
    oleh_user VARCHAR(60) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_import_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS usage_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    tahun SMALLINT UNSIGNED NOT NULL,
    bulan TINYINT UNSIGNED NOT NULL,
    printer_kode VARCHAR(16) NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    bw_copy INT NOT NULL DEFAULT 0,
    color_copy INT NOT NULL DEFAULT 0,
    bw_print INT NOT NULL DEFAULT 0,
    color_print INT NOT NULL DEFAULT 0,
    sumber_import_id INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_usage_period_printer_user (tahun, bulan, printer_kode, user_id),
    KEY idx_usage_period (tahun, bulan),
    KEY idx_usage_user (user_id),
    CONSTRAINT fk_usage_printer FOREIGN KEY (printer_kode) REFERENCES printers (kode) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_usage_employee FOREIGN KEY (user_id) REFERENCES employees (user_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_usage_import FOREIGN KEY (sumber_import_id) REFERENCES import_history (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS billing_months (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    tahun SMALLINT UNSIGNED NOT NULL,
    bulan TINYINT UNSIGNED NOT NULL,
    nama_sheet VARCHAR(100) NULL DEFAULT '',
    rental DOUBLE NOT NULL DEFAULT 11000000,
    include_bw DOUBLE NOT NULL DEFAULT 20000,
    tarif_bw DOUBLE NOT NULL DEFAULT 100,
    include_color DOUBLE NOT NULL DEFAULT 1700,
    tarif_color DOUBLE NOT NULL DEFAULT 1400,
    ppn_persen DOUBLE NOT NULL DEFAULT 11,
    excel_gran_total DOUBLE NULL,
    catatan VARCHAR(255) NULL DEFAULT '',
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_billing_period (tahun, bulan)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS billing_readings (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    billing_month_id INT UNSIGNED NOT NULL,
    printer_kode VARCHAR(16) NOT NULL,
    bw_copy_lalu DOUBLE NULL,
    bw_copy_kini DOUBLE NULL,
    print_lalu DOUBLE NULL,
    print_kini DOUBLE NULL,
    a4_lalu DOUBLE NULL,
    a4_kini DOUBLE NULL,
    a3_lalu DOUBLE NULL,
    a3_kini DOUBLE NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_billing_reading_month_printer (billing_month_id, printer_kode),
    CONSTRAINT fk_reading_month FOREIGN KEY (billing_month_id) REFERENCES billing_months (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_reading_printer FOREIGN KEY (printer_kode) REFERENCES printers (kode) ON DELETE RESTRICT ON UPDATE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS settings (
    kunci VARCHAR(64) NOT NULL,
    nilai VARCHAR(255) NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (kunci)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

const SQLITE_SCHEMA_STATEMENTS = [
  `PRAGMA foreign_keys = ON`,
  `CREATE TABLE IF NOT EXISTS app_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    nama TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','viewer')) DEFAULT 'viewer',
    aktif INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL UNIQUE,
    keterangan TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS employees (
    user_id TEXT PRIMARY KEY,
    nama TEXT NOT NULL,
    department_id INTEGER NULL REFERENCES departments(id) ON DELETE SET NULL ON UPDATE CASCADE,
    aktif INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS printers (
    kode TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    equipment TEXT DEFAULT '',
    serial TEXT DEFAULT '',
    lokasi TEXT DEFAULT '',
    urutan INTEGER NOT NULL DEFAULT 0,
    aktif INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS import_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jenis TEXT NOT NULL CHECK(jenis IN ('log','department','billing')),
    nama_file TEXT NOT NULL,
    tahun INTEGER NULL,
    bulan INTEGER NULL,
    jumlah_baru INTEGER NOT NULL DEFAULT 0,
    jumlah_update INTEGER NOT NULL DEFAULT 0,
    jumlah_lewat INTEGER NOT NULL DEFAULT 0,
    catatan TEXT DEFAULT '',
    oleh_user TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS usage_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tahun INTEGER NOT NULL,
    bulan INTEGER NOT NULL,
    printer_kode TEXT NOT NULL REFERENCES printers(kode) ON DELETE RESTRICT ON UPDATE CASCADE,
    user_id TEXT NOT NULL REFERENCES employees(user_id) ON DELETE CASCADE ON UPDATE CASCADE,
    bw_copy INTEGER NOT NULL DEFAULT 0,
    color_copy INTEGER NOT NULL DEFAULT 0,
    bw_print INTEGER NOT NULL DEFAULT 0,
    color_print INTEGER NOT NULL DEFAULT 0,
    sumber_import_id INTEGER NULL REFERENCES import_history(id) ON DELETE SET NULL ON UPDATE CASCADE,
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE(tahun, bulan, printer_kode, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS billing_months (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tahun INTEGER NOT NULL,
    bulan INTEGER NOT NULL,
    nama_sheet TEXT DEFAULT '',
    rental REAL NOT NULL DEFAULT 11000000,
    include_bw REAL NOT NULL DEFAULT 20000,
    tarif_bw REAL NOT NULL DEFAULT 100,
    include_color REAL NOT NULL DEFAULT 1700,
    tarif_color REAL NOT NULL DEFAULT 1400,
    ppn_persen REAL NOT NULL DEFAULT 11,
    excel_gran_total REAL NULL,
    catatan TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE(tahun, bulan)
  )`,
  `CREATE TABLE IF NOT EXISTS billing_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    billing_month_id INTEGER NOT NULL REFERENCES billing_months(id) ON DELETE CASCADE ON UPDATE CASCADE,
    printer_kode TEXT NOT NULL REFERENCES printers(kode) ON DELETE RESTRICT ON UPDATE CASCADE,
    bw_copy_lalu REAL NULL,
    bw_copy_kini REAL NULL,
    print_lalu REAL NULL,
    print_kini REAL NULL,
    a4_lalu REAL NULL,
    a4_kini REAL NULL,
    a3_lalu REAL NULL,
    a3_kini REAL NULL,
    UNIQUE(billing_month_id, printer_kode)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    kunci TEXT PRIMARY KEY,
    nilai TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_usage_period ON usage_logs(tahun, bulan)`,
  `CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_logs(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees(department_id)`,
];

function wrapMysqlConnection(
  conn: mysql.Pool | mysql.PoolConnection,
  label: string,
  pool?: mysql.Pool
): DbClient {
  const client: DbClient = {
    driver: 'mysql',
    label,
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const [rows] = await conn.execute(sql, params as never[]);
      return rows as T[];
    },
    async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const rows = await client.query<T>(sql, params);
      return rows[0] ?? null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<RunResult> {
      const [result] = await conn.execute(sql, params as never[]);
      const header = result as mysql.ResultSetHeader;
      return {
        insertId: Number(header.insertId || 0),
        affectedRows: Number(header.affectedRows || 0),
      };
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      if (!pool) return fn(client);
      const txConn = await pool.getConnection();
      try {
        await txConn.beginTransaction();
        const txClient = wrapMysqlConnection(txConn, label);
        const out = await fn(txClient);
        await txConn.commit();
        return out;
      } catch (err) {
        await txConn.rollback();
        throw err;
      } finally {
        txConn.release();
      }
    },
    async close() {
      if (pool) await pool.end();
    },
  };
  return client;
}

function wrapSqlite(db: Database.Database, label: string): DbClient {
  const client: DbClient = {
    driver: 'sqlite',
    label,
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
    async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ?? null;
    },
    async execute(sql: string, params: unknown[] = []): Promise<RunResult> {
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return {
        insertId: Number(info.lastInsertRowid || 0),
        affectedRows: Number(info.changes || 0),
      };
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      // better-sqlite3 is synchronous; handle async transactions manually with BEGIN/COMMIT
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = await fn(client);
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async close() {
      db.close();
    },
  };
  return client;
}

async function seedDefaults(db: DbClient): Promise<void> {
  const printers = [
    ['A', 'SOMIC - Printer A', '868529', '596168', 'Office Lt.2', 1],
    ['B', 'SOMIC - Printer B', '868530', '596169', 'Office Lt.2', 2],
    ['C', 'SOMIC - Printer C', '868531', '596170', 'QC Room Lt.1', 3],
    ['D', 'SOMIC - Printer D', '868532', '596171', 'Kaizen Lt.1', 4],
  ] as const;

  for (const [kode, model, equipment, serial, lokasi, urutan] of printers) {
    const existing = await db.queryOne<{ kode: string; model: string; serial: string }>(
      'SELECT kode, model, serial FROM printers WHERE kode = ?',
      [kode]
    );
    if (!existing) {
      await db.execute(
        'INSERT INTO printers (kode, model, equipment, serial, lokasi, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [kode, model, equipment, serial, lokasi, urutan, 1]
      );
    } else if (existing.model === `Printer ${kode}` && (!existing.serial || existing.serial === '')) {
      await db.execute(
        'UPDATE printers SET model = ?, equipment = ?, serial = ?, lokasi = ? WHERE kode = ?',
        [model, equipment, serial, lokasi, kode]
      );
    }
  }

  for (const [kunci, nilai] of Object.entries(DEFAULT_BIAYA)) {
    const existing = await db.queryOne('SELECT kunci FROM settings WHERE kunci = ?', [kunci]);
    if (!existing) {
      await db.execute('INSERT INTO settings (kunci, nilai) VALUES (?, ?)', [kunci, String(nilai)]);
    }
  }
}

let singletonDb: DbClient | null = null;

export async function initDatabase(): Promise<DbClient> {
  if (singletonDb) return singletonDb;

  const preferred = (process.env.DB_DRIVER || 'auto').toLowerCase();
  const hasMysqlHost = Boolean(process.env.DB_HOST);
  const dbName = process.env.DB_NAME || 'printmon_db';

  if (preferred === 'mysql' || (preferred === 'auto' && hasMysqlHost)) {
    try {
      const host = process.env.DB_HOST || '127.0.0.1';
      const port = Number(process.env.DB_PORT || 3306);
      const user = process.env.DB_USER || 'root';
      const password = process.env.DB_PASSWORD || '';

      // Ensure DB exists first when using root XAMPP
      const initConn = await mysql.createConnection({ host, port, user, password });
      await initConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
      );
      await initConn.end();

      const pool = mysql.createPool({
        host,
        port,
        user,
        password,
        database: dbName,
        waitForConnections: true,
        connectionLimit: 10,
        charset: 'utf8mb4',
      });
      await pool.query('SELECT 1');

      const client = wrapMysqlConnection(pool, `MySQL (${dbName}@${host}:${port})`, pool);
      for (const stmt of MYSQL_SCHEMA_STATEMENTS) {
        await client.execute(stmt);
      }
      await seedDefaults(client);
      singletonDb = client;
      console.log(`[DB] Terhubung ke ${client.label}`);
      return client;
    } catch (err) {
      if (preferred === 'mysql') {
        throw new Error(
          `Gagal terhubung ke MySQL (${process.env.DB_HOST || '127.0.0.1'}): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      console.warn(
        `[DB] MySQL tidak tersedia (${err instanceof Error ? err.message : String(err)}). Beralih otomatis ke SQLite uji lokal.`
      );
    }
  }

  // Fallback SQLite for preview / local test without XAMPP
  const sqlitePath = path.resolve(process.env.SQLITE_PATH || './data/printmon.sqlite');
  const dir = path.dirname(sqlitePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const sqlite = new Database(sqlitePath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
    sqlite.exec(stmt);
  }
  const client = wrapSqlite(sqlite, `SQLite Uji (${path.basename(sqlitePath)})`);
  await seedDefaults(client);
  singletonDb = client;
  console.log(`[DB] Aktif menggunakan ${client.label}`);
  return client;
}

export function getDb(): DbClient {
  if (!singletonDb) throw new Error('Database belum diinisialisasi.');
  return singletonDb;
}
