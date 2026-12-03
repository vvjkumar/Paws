import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPgliteDb } from '../db-pglite.js';
import { MIGRATION_COUNT } from '../db.js';
import { freshDb } from './helpers.js';

test('migrations run once and survive a restart', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'paws-')), 'pg');
  let db = openPgliteDb(dir);
  await db.ready();
  assert.equal((await db.get('SELECT MAX(version) AS v FROM schema_migrations')).v, MIGRATION_COUNT);
  const { id } = await db.get(`INSERT INTO users (username, pass_hash, created_at) VALUES ('alex', 'x', $1) RETURNING id`, [Date.now()]);
  assert.equal(typeof (await db.get('SELECT created_at FROM users WHERE id = $1', [id])).created_at, 'number', 'BIGINT comes back as a number');
  await db.close();

  db = openPgliteDb(dir);
  await db.ready();
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM schema_migrations')).n, MIGRATION_COUNT);
  assert.equal((await db.get(`SELECT id FROM users WHERE lower(username) = 'alex'`)).id, id);
  await assert.rejects(db.run(`INSERT INTO users (username, pass_hash, created_at) VALUES ('ALEX', 'x', 1)`), { code: '23505' });
  await db.close();
});

test('transactions roll back on error', async () => {
  const db = await freshDb();
  await assert.rejects(db.tx(async (x) => {
    await x.run(`INSERT INTO users (username, pass_hash, created_at) VALUES ('temp', 'x', 1)`);
    throw new Error('boom');
  }), /boom/);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM users')).n, 0);
  await db.close();
});

test('a live v1 database upgrades to v2 without losing data, and Apple-only users become possible', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'paws-')), 'pg');
  let db = openPgliteDb(dir, { maxVersion: 1 });
  await db.ready();
  assert.equal((await db.get('SELECT MAX(version) AS v FROM schema_migrations')).v, 1);
  const now = Date.now();
  const u = await db.get(`INSERT INTO users (username, pass_hash, created_at) VALUES ('alex', 'scrypt$x$y', $1) RETURNING id`, [now]);
  const g = await db.get(`INSERT INTO users (google_sub, email, display_name, created_at) VALUES ('g-1', 'g@example.com', 'Gee', $1) RETURNING id`, [now]);
  const d = await db.get(`INSERT INTO dogs (name, created_by, created_at) VALUES ('Finn', $1, $2) RETURNING id`, [u.id, now]);
  await db.run(`INSERT INTO dog_members (dog_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', $3)`, [d.id, u.id, now]);
  await db.run(`INSERT INTO events (dog_id, type, occurred_at, pee, created_by, created_at) VALUES ($1, 'potty', $2, 1, $3, $2)`, [d.id, now, u.id]);
  await db.run(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('h', $1, $2)`, [u.id, now + 1e9]);
  await db.close();

  db = openPgliteDb(dir);
  await db.ready();
  assert.equal((await db.get('SELECT MAX(version) AS v FROM schema_migrations')).v, MIGRATION_COUNT);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM users')).n, 2);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM events')).n, 1);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM sessions')).n, 1);
  const row = await db.get('SELECT push_hold, push_activity, quiet_start, quiet_end, apple_sub FROM users WHERE id = $1', [u.id]);
  assert.deepEqual({ ...row }, { push_hold: true, push_activity: true, quiet_start: 22, quiet_end: 7, apple_sub: null });
  // Apple-only users are now allowed; users with no login method at all still are not.
  await db.run(`INSERT INTO users (apple_sub, created_at) VALUES ('a-1', $1)`, [now]);
  await assert.rejects(db.run(`INSERT INTO users (email, created_at) VALUES ('x@example.com', $1)`, [now]), { code: '23514' });
  await assert.rejects(db.run(`INSERT INTO users (apple_sub, created_at) VALUES ('a-1', $1)`, [now]), { code: '23505' });
  await db.close();
});
