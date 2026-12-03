import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db.js';

test('v1 databases migrate to packs without losing data', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'paws-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE TABLE dogs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, breed TEXT, birthday TEXT,
      goal_breaks INTEGER NOT NULL DEFAULT 3, goal_hold_minutes INTEGER NOT NULL DEFAULT 360, photo BLOB, photo_type TEXT, photo_version INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, dog_id INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE, type TEXT NOT NULL, occurred_at INTEGER NOT NULL,
      pee INTEGER NOT NULL DEFAULT 0, poop INTEGER NOT NULL DEFAULT 0, note TEXT, created_at INTEGER NOT NULL);
    INSERT INTO users VALUES (1, 'alex', 'scrypt$x$y', 1), (2, 'blair', 'scrypt$x$y', 2);
    INSERT INTO sessions VALUES ('tok', 1, 9999999999999);
    INSERT INTO dogs (id, user_id, name, goal_breaks, created_at) VALUES (10, 1, 'Milo', 4, 1), (11, 2, 'Luna', 3, 2);
    INSERT INTO events (dog_id, type, occurred_at, pee, created_at) VALUES (10, 'potty', 100, 1, 1), (11, 'meal', 200, 0, 2);
  `);
  old.close();

  const db = openDb(file);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
  assert.deepEqual(db.prepare('SELECT dog_id, user_id, role FROM dog_members ORDER BY dog_id').all().map((r) => ({ ...r })),
    [{ dog_id: 10, user_id: 1, role: 'owner' }, { dog_id: 11, user_id: 2, role: 'owner' }]);
  assert.equal(db.prepare('SELECT goal_breaks FROM dogs WHERE id = 10').get().goal_breaks, 4);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events').get().n, 2);
  assert.equal(db.prepare('SELECT user_id FROM sessions').get().user_id, 1);
  // Cascades still work after the table rebuild
  db.prepare('DELETE FROM dogs WHERE id = 11').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events').get().n, 1);
  // Opening again is a no-op
  db.close();
  assert.equal(openDb(file).prepare('PRAGMA user_version').get().user_version, 2);
});
