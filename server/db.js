// SQLite storage using Node's built-in driver (no native dependencies).
// Schema changes are versioned with PRAGMA user_version.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const EVENT_TYPES = ['potty', 'meal', 'accident', 'water_away', 'water_back'];

const MIGRATIONS = [
  // 1: original single-owner schema (no-op on databases created by v1 of the app)
  `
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
  `,
  // 2: Google sign-in + shared packs (many people → one dog) + invites + event authorship
  `
    CREATE TABLE users_new (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT UNIQUE COLLATE NOCASE,
      pass_hash     TEXT,
      google_sub    TEXT UNIQUE,
      email         TEXT,
      display_name  TEXT,
      created_at    INTEGER NOT NULL,
      CHECK (pass_hash IS NOT NULL OR google_sub IS NOT NULL)
    );
    INSERT INTO users_new (id, username, pass_hash, created_at)
      SELECT id, username, pass_hash, created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;

    CREATE TABLE dogs_new (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      name               TEXT NOT NULL,
      breed              TEXT,
      birthday           TEXT,
      goal_breaks        INTEGER NOT NULL DEFAULT 3,
      goal_hold_minutes  INTEGER NOT NULL DEFAULT 360,
      photo              BLOB,
      photo_type         TEXT,
      photo_version      INTEGER NOT NULL DEFAULT 0,
      created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at         INTEGER NOT NULL
    );
    INSERT INTO dogs_new (id, name, breed, birthday, goal_breaks, goal_hold_minutes, photo, photo_type, photo_version, created_by, created_at)
      SELECT id, name, breed, birthday, goal_breaks, goal_hold_minutes, photo, photo_type, photo_version, user_id, created_at FROM dogs;
    DROP TABLE dogs;
    ALTER TABLE dogs_new RENAME TO dogs;

    CREATE TABLE dog_members (
      dog_id     INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role       TEXT NOT NULL CHECK (role IN ('owner','member')),
      joined_at  INTEGER NOT NULL,
      PRIMARY KEY (dog_id, user_id)
    );
    INSERT INTO dog_members (dog_id, user_id, role, joined_at)
      SELECT id, created_by, 'owner', created_at FROM dogs WHERE created_by IS NOT NULL;

    CREATE TABLE invites (
      code        TEXT PRIMARY KEY,
      dog_id      INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at  INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL,
      revoked_at  INTEGER
    );
    CREATE INDEX invites_dog ON invites(dog_id);

    ALTER TABLE events ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
  `,
];

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

export function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    // Table rebuilds need foreign keys off (SQLite's documented 12-step procedure).
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(MIGRATIONS[v]);
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`Migration ${v + 1} left ${broken.length} broken foreign keys`);
      db.exec(`PRAGMA user_version = ${v + 1};`);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}
