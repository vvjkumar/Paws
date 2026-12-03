// Self-hosted entry point (npm start, Docker). On Vercel, api/index.js is used instead.
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createApp } from './app.js';
import { googleConfig } from './google.js';
import { nativeOptions, describeNative } from './config.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const prod = process.env.NODE_ENV === 'production';
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;

// With a DATABASE_URL, use that Postgres server. Without one, keep a local
// Postgres (PGlite) in ./data/pglite, so `npm run dev` needs no setup.
const db = url
  ? (await import('./db-pg.js')).openPgDb(url)
  : (await import('./db-pglite.js')).openPgliteDb(process.env.PGLITE_DIR || join(root, 'data', 'pglite'));
await db.ready();

const native = nativeOptions();
const app = createApp(db, {
  secureCookies: prod && process.env.INSECURE_COOKIES !== '1',
  staticDir: join(root, 'dist'),
  google: googleConfig(),
  ...native,
});

app.listen(PORT, () => {
  const where = url ? 'Postgres (DATABASE_URL)' : 'local PGlite in data/pglite';
  console.log(`🐾 Paws listening on http://localhost:${PORT}  (db: ${where}, Google sign-in: ${googleConfig() ? 'on' : 'off'}, ${describeNative(native)})`);
});
