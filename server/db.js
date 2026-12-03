// Postgres storage. One small async interface over two drivers:
//   - node-postgres (`pg`) for a real server such as Neon on Vercel  → db-pg.js
//   - PGlite (Postgres compiled to WASM) for local dev, tests and self-hosting → db-pglite.js
// Every query uses $1-style placeholders. Times are stored as epoch milliseconds (BIGINT).

export const EVENT_TYPES = ['potty', 'meal', 'accident', 'water_away', 'water_back'];

const MIGRATIONS = [
  // 1: users (password and/or Google), sessions, dogs shared by a pack, invites, events.
  `
    CREATE TABLE users (
      id            SERIAL PRIMARY KEY,
      username      TEXT,
      pass_hash     TEXT,
      google_sub    TEXT UNIQUE,
      email         TEXT,
      display_name  TEXT,
      created_at    BIGINT NOT NULL,
      CHECK (pass_hash IS NOT NULL OR google_sub IS NOT NULL)
    );
    CREATE UNIQUE INDEX users_username_lower ON users (lower(username));

    CREATE TABLE sessions (
      token_hash  TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  BIGINT NOT NULL
    );
    CREATE INDEX sessions_user ON sessions(user_id);

    CREATE TABLE dogs (
      id                 SERIAL PRIMARY KEY,
      name               TEXT NOT NULL,
      breed              TEXT,
      birthday           TEXT,
      goal_breaks        INTEGER NOT NULL DEFAULT 3,
      goal_hold_minutes  INTEGER NOT NULL DEFAULT 360,
      photo              BYTEA,
      photo_type         TEXT,
      photo_version      INTEGER NOT NULL DEFAULT 0,
      created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at         BIGINT NOT NULL
    );

    CREATE TABLE dog_members (
      dog_id     INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role       TEXT NOT NULL CHECK (role IN ('owner','member')),
      joined_at  BIGINT NOT NULL,
      PRIMARY KEY (dog_id, user_id)
    );

    CREATE TABLE invites (
      code        TEXT PRIMARY KEY,
      dog_id      INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at  BIGINT NOT NULL,
      expires_at  BIGINT NOT NULL,
      revoked_at  BIGINT
    );
    CREATE INDEX invites_dog ON invites(dog_id);

    CREATE TABLE events (
      id          SERIAL PRIMARY KEY,
      dog_id      INTEGER NOT NULL REFERENCES dogs(id) ON DELETE CASCADE,
      type        TEXT NOT NULL CHECK (type IN ('potty','meal','accident','water_away','water_back')),
      occurred_at BIGINT NOT NULL,
      pee         SMALLINT NOT NULL DEFAULT 0,
      poop        SMALLINT NOT NULL DEFAULT 0,
      note        TEXT,
      created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at  BIGINT NOT NULL
    );
    CREATE INDEX events_dog_time ON events(dog_id, occurred_at);
  `,
  // 2: native iOS app support. Sign in with Apple, one-time handoff codes for the
  //    browser-based Google flow, push devices, notification preferences, and the
  //    hold-reminder queue. Additive only: existing rows and the web app keep working.
  `
    ALTER TABLE users ADD COLUMN apple_sub TEXT;
    CREATE UNIQUE INDEX users_apple_sub ON users (apple_sub) WHERE apple_sub IS NOT NULL;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_check;
    ALTER TABLE users ADD CONSTRAINT users_has_login CHECK (pass_hash IS NOT NULL OR google_sub IS NOT NULL OR apple_sub IS NOT NULL);
    ALTER TABLE users ADD COLUMN push_hold BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN push_activity BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN quiet_start SMALLINT NOT NULL DEFAULT 22;
    ALTER TABLE users ADD COLUMN quiet_end SMALLINT NOT NULL DEFAULT 7;

    CREATE TABLE auth_codes (
      code_hash   TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenge   TEXT NOT NULL,
      expires_at  BIGINT NOT NULL
    );

    CREATE TABLE devices (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token       TEXT NOT NULL UNIQUE,
      platform    TEXT NOT NULL DEFAULT 'ios',
      environment TEXT NOT NULL DEFAULT 'production' CHECK (environment IN ('sandbox','production')),
      tz          TEXT,
      app_version TEXT,
      created_at  BIGINT NOT NULL,
      updated_at  BIGINT NOT NULL
    );
    CREATE INDEX devices_user ON devices(user_id);

    CREATE TABLE dog_reminders (
      dog_id     INTEGER PRIMARY KEY REFERENCES dogs(id) ON DELETE CASCADE,
      due_at     BIGINT NOT NULL,
      anchor_at  BIGINT NOT NULL,
      sent_at    BIGINT
    );
    CREATE INDEX dog_reminders_due ON dog_reminders(due_at) WHERE sent_at IS NULL;
  `
];

// Arbitrary constant so concurrent cold starts don't run migrations twice.
const MIGRATION_LOCK = 724_119_001;

/**
 * Wrap a driver ({ query(sql, params) → {rows, rowCount}, transaction(fn), close() })
 * in the helpers the app uses. Migrations run once, before the first query (see ready()).
 */
export function createDb(driver, { maxVersion = Infinity } = {}) {
  const wrap = (exec) => ({
    all: async (sql, params = []) => (await exec(sql, params)).rows,
    get: async (sql, params = []) => (await exec(sql, params)).rows[0],
    run: async (sql, params = []) => {
      const r = await exec(sql, params);
      return { changes: r.rowCount, rows: r.rows };
    },
  });

  // Migrations run lazily inside the first request that needs the database, never in
  // the background: a serverless instance can be frozen right after it responds, and a
  // half-finished migration would then hold its lock. A failed attempt is retried.
  let readyPromise = null;
  const ready = () => {
    if (!readyPromise) {
      readyPromise = migrate(driver, maxVersion).catch((err) => { readyPromise = null; throw err; });
    }
    return readyPromise;
  };
  const base = wrap(async (sql, params) => { await ready(); return driver.query(sql, params); });

  return {
    ...base,
    ready,
    /** Run fn inside one transaction; fn receives the same all/get/run helpers. */
    async tx(fn) {
      await ready();
      return driver.transaction((t) => fn(wrap((sql, params) => t.query(sql, params))));
    },
    close: () => driver.close(),
  };
}

async function migrate(driver, maxVersion = Infinity) {
  // A serverless instance frozen mid-migration leaves its session "idle in transaction"
  // while holding the lock. After 30s it is clearly abandoned: end it so its work rolls back.
  await driver.query(`
    SELECT pg_terminate_backend(a.pid)
    FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory' AND l.classid = 0 AND l.objid = $1 AND l.granted
      AND a.pid <> pg_backend_pid()
      AND a.state = 'idle in transaction' AND a.state_change < now() - interval '30 seconds'`,
  [MIGRATION_LOCK]).catch((err) => console.warn('Could not clear a stale migration lock:', err.message));
  await driver.transaction(async (t) => {
    // Never wait forever on a lock held by a stuck instance; give up and retry later.
    await t.query("SET LOCAL lock_timeout = '15s'");
    await t.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await t.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)');
    const { rows } = await t.query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
    for (let v = Number(rows[0].v); v < Math.min(MIGRATIONS.length, maxVersion); v++) {
      for (const stmt of splitStatements(MIGRATIONS[v])) await t.query(stmt);
      await t.query('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)', [v + 1, Date.now()]);
    }
  });
  await driver.query('DELETE FROM sessions WHERE expires_at < $1', [Date.now()]);
}

// Prepared statements (used by both drivers when params are passed) take one statement at a time.
const splitStatements = (sql) => sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);

export const MIGRATION_COUNT = MIGRATIONS.length;
