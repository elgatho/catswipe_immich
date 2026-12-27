import fs from 'node:fs';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../types.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  immich_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','expired')),
  UNIQUE (device_id, immich_user_id)
);
CREATE TABLE IF NOT EXISTS decisions (
  immich_user_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('keep','trash')),
  state TEXT NOT NULL CHECK (state IN ('kept','pending','trashed','failed')),
  due_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (immich_user_id, asset_id)
);
CREATE INDEX IF NOT EXISTS decisions_due ON decisions (state, due_at);
`;

export function openDb(dataDir: string): Db {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'catswipe.db');
  // nazwa sprzed rebrandingu: przenieś bazę, żeby nie zgubić decyzji
  const legacy = path.join(dataDir, 'swiper.db');
  if (!fs.existsSync(file) && fs.existsSync(legacy)) {
    for (const ext of ['-wal', '-shm', '']) if (fs.existsSync(legacy + ext)) fs.renameSync(legacy + ext, file + ext);
  }
  const db = new BetterSqlite3(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // kolumny dodane po pierwszym wydaniu; stare wiersze: `favorite_seen` = 0, czyli ostrożniej
  const have = new Set((db.pragma('table_info(decisions)') as { name: string }[]).map((c) => c.name));
  for (const [name, type] of [
    ['favorite_seen', 'INTEGER NOT NULL DEFAULT 0'], ['file_name', 'TEXT'],
    ['reason', 'TEXT'], ['told', 'INTEGER NOT NULL DEFAULT 0'], ['trashed_at', 'INTEGER'],
  ]) if (!have.has(name)) db.exec(`ALTER TABLE decisions ADD COLUMN ${name} ${type}`);
  return db;
}
