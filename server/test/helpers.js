import { openDb } from '../db.js';
import { createApp } from '../app.js';

/** Spins up the app on a random port; returns a client factory with per-client cookie jars. */
export async function startServer(options = {}) {
  const db = options.db || openDb(':memory:');
  const app = createApp(db, options);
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
        body: ct.includes('json') ? await res.json() : await res.arrayBuffer(),
      };
    };
    return { call, jar };
  };
  return { base, client, db, close: () => server.close() };
}
