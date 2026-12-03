// SQLite storage using Node's built-in driver (no native dependencies).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const EVENT_TYPES = ['potty', 'meal', 'accident', 'water_away', 'water_back'];

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash   TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash  TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS dogs (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id            INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      name               TEXT NOT NULL,
      breed              TEXT,
      birthday           TEXT,
      goal_breaks        INTEGER NOT NULL DEFAULT 3,
      goal_hold_minutes  INTEGER NOT NULL DEFAULT 360,
      photo              BLOB,
      photo_type         TEXT,
      photo_version      INTEGER NOT NULL DEFAULT 0,
      created_at         INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      dog_id      INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      type        TEXT NOT NULL CHECK (type IN ('potty','meal','accident','water_away','water_back')),
      occurred_at INTEGER NOT NULL,
      pee         INTEGER NOT NULL DEFAULT 0,
      poop        INTEGER NOT NULL DEFAULT 0,
      note        TEXT,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_dog_time ON events(dog_id, occurred_at);
  `);
  return db;
}
