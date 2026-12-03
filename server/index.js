import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { googleConfig } from './google.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DATABASE_PATH || join(root, 'data', 'paws.db');
const prod = process.env.NODE_ENV === 'production';

const db = openDb(DB_FILE);
const app = createApp(db, {
  secureCookies: prod && process.env.INSECURE_COOKIES !== '1',
  staticDir: join(root, 'dist'),
  google: googleConfig(),
});

app.listen(PORT, () => {
  console.log(`🐾 Paws listening on http://localhost:${PORT}  (db: ${DB_FILE}, Google sign-in: ${googleConfig() ? 'on' : 'off'})`);
});
