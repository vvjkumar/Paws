// node-postgres driver, for Neon (or any Postgres) in production.
import pg from 'pg';
import { createDb } from './db.js';

// BIGINT (epoch ms, COUNT) → JS number. Safe: values stay far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

export function openPgDb(connectionString, { onPool } = {}) {
  const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000 });
  pool.on('error', (err) => console.error('Postgres pool error', err));
  onPool?.(pool);
  return createDb({
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (sql, params) => client.query(sql, params) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
}
