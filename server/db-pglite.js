// PGlite driver: real Postgres in-process (WASM). No database server needed for
// local development, tests, or a single-container self-hosted install.
import { PGlite, types } from '@electric-sql/pglite';
import { mkdirSync } from 'node:fs';
import { createDb } from './db.js';

const parsers = { [types.INT8]: (v) => Number(v) };
const normalize = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });

/** dir: a folder to persist into, or omitted for an in-memory database. */
export function openPgliteDb(dir, { maxVersion } = {}) {
  if (dir) mkdirSync(dir, { recursive: true });
  const pg = new PGlite(dir, { parsers });
  return createDb({
    query: async (sql, params) => normalize(await pg.query(sql, params)),
    transaction: (fn) => pg.transaction((t) => fn({ query: async (sql, params) => normalize(await t.query(sql, params)) })),
    close: () => pg.close(),
  }, { maxVersion });
}
