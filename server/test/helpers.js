import { randomBytes } from 'node:crypto';
import { openPgliteDb } from '../db-pglite.js';

/**
 * A fresh, empty database. Uses in-process PGlite, or a real Postgres server when
 * TEST_DATABASE_URL is set (a new database is created on it for each call).
 */
export async function freshDb() {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) return openPgliteDb();
  const { default: pg } = await import('pg');
  const { openPgDb } = await import('../db-pg.js');
  const name = `paws_test_${randomBytes(6).toString('hex')}`;
  const c = new pg.Client(admin);
  await c.connect();
  await c.query(`CREATE DATABASE ${name}`);
  await c.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  return openPgDb(url.toString());
}
import { createApp } from '../app.js';

/** Spins up the app on a random port; returns a client factory with per-client cookie jars. */
export async function startServer(options = {}) {
  const ownDb = !options.db;
  const db = options.db || await freshDb();
  await db.ready();
  // Background work (push sends) is collected so tests can wait for it with drain().
  const pending = [];
  const app = createApp(db, { background: (p) => { pending.push(p.catch((e) => { console.error('BACKGROUND ERROR', e); })); }, ...options });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const client = () => {
    const jar = new Map();
    const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const store = (res) => {
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(';');
        const i = pair.indexOf('=');
        const k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim();
        const expired = attrs.some((a) => /expires=Thu, 01 Jan 1970/i.test(a)) || v === '';
        if (expired) jar.delete(k); else jar.set(k, v);
      }
    };
    const call = async (method, path, body, headers = {}) => {
      const isBin = body instanceof Uint8Array;
      const res = await fetch(base + path, {
        method,
        redirect: 'manual',
        headers: {
          'x-paws': '1',
          ...(body && !isBin ? { 'content-type': 'application/json' } : {}),
          ...(jar.size ? { cookie: cookieHeader() } : {}),
          ...headers,
        },
        body: isBin ? body : body ? JSON.stringify(body) : undefined,
      });
      store(res);
      const ct = res.headers.get('content-type') || '';
      return {
        status: res.status,
        location: res.headers.get('location'),
        headers: Object.fromEntries(res.headers),
        body: ct.includes('json') ? await res.json() : await res.arrayBuffer(),
      };
    };
    return { call, jar };
  };
  return { base, client, db, drain: async () => { while (pending.length) await Promise.allSettled(pending.splice(0)); },
    close: async () => { server.close(); if (ownDb) await db.close(); } };
}
