// node-postgres driver, for Neon (or any Postgres) in production.
import pg from 'pg';
import { createDb } from './db.js';

// BIGINT (epoch ms, COUNT) → JS number. Safe: values stay far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

// Hosted Postgres URLs say sslmode=require; pg already verifies the certificate for that
// (verify-full) and warns about a future change. Say verify-full explicitly to keep it.
const strictSsl = (url) => url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, '$1verify-full');

export function openPgDb(connectionString, { onPool, maxVersion } = {}) {
  const pool = new pg.Pool({
    connectionString: strictSsl(connectionString),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => console.error('Postgres pool error', err));
  onPool?.(pool);
  return createDb({
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // If this instance is frozen mid-transaction, the server ends the session
        // instead of holding its locks indefinitely.
        await client.query("SET LOCAL idle_in_transaction_session_timeout = '20s'");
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
  }, { maxVersion });
}
