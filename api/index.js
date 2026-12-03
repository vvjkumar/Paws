// Vercel entry point: every /api/* request is rewritten here (see vercel.json).
// The Vite build in dist/ is served by Vercel's CDN, not by this function.
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { createApp } from '../server/app.js';
import { openPgDb } from '../server/db-pg.js';
import { googleConfig } from '../server/google.js';
import { nativeOptions } from '../server/config.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Connect a Postgres database (e.g. Neon) to this Vercel project.');
}

const db = url
  ? openPgDb(url, { onPool: attachDatabasePool }) // lets Fluid compute close idle connections cleanly
  : null;

const app = db
  ? createApp(db, { secureCookies: true, google: googleConfig(), background: (p) => waitUntil(p.catch((e) => console.error('background task failed', e))), ...nativeOptions() })
  : (req, res) => {
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'The database isn’t connected yet.' }));
  };

export default app;
