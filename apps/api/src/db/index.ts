import Database from 'better-sqlite3';
import { MIGRATIONS } from './schema.js';

export type DB = Database.Database;

export function openDb(file = ':memory:'): DB {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db: DB) {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const done = new Set((db.prepare('SELECT id FROM _migrations').all() as Array<{ id: number }>).map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, new Date().toISOString());
    })();
  }
}

/** Đọc cột JSON an toàn. */
export const j = <T = any>(s: unknown, fallback: T = null as T): T => {
  if (s == null || s === '') return fallback;
  try {
    return JSON.parse(String(s)) as T;
  } catch {
    return fallback;
  }
};
export const js = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
export const b = (v: unknown) => (v ? 1 : 0);
