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
