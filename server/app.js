import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import {
  SESSION_COOKIE, SESSION_TTL_MS, hashPassword, verifyPassword, newSessionToken,
  hashToken, validateCredentials, rateLimiter,
} from './auth.js';
import { EVENT_TYPES } from './db.js';
import { OAUTH_COOKIE, beginGoogleAuth, finishGoogleAuth, readOAuthCookie } from './google.js';
import { createAppleVerifier } from './apple.js';
import { createPush } from './push.js';
import { isValidTz, startOfDayInTz } from './tz.js';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const AUTH_CODE_TTL_MS = 2 * 60 * 1000;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ }
  }
  return out;
}

export function normalizeInviteCode(code) {
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}
function newInviteCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

const displayName = (u) => u?.display_name || u?.username || 'Someone';

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    displayName: displayName(u),
    email: u.email,
    hasPassword: !!u.pass_hash,
    google: !!u.google_sub,
    apple: !!u.apple_sub,
    notifications: { hold: !!u.push_hold, activity: !!u.push_activity, quietStart: u.quiet_start, quietEnd: u.quiet_end },
  };
}

function publicDog(dog) {
  if (!dog) return null;
  return {
    id: dog.id,
    name: dog.name,
    breed: dog.breed,
    birthday: dog.birthday,
    goalBreaks: dog.goal_breaks,
    goalHoldMinutes: dog.goal_hold_minutes,
    hasPhoto: !!dog.photo_type,
    photoVersion: dog.photo_version,
  };
}

function publicEvent(e) {
  return {
    id: e.id,
    type: e.type,
    occurredAt: e.occurred_at,
    pee: !!e.pee,
    poop: !!e.poop,
    note: e.note || '',
    createdBy: e.created_by ?? null,
  };
}

function cleanText(v, max) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function validateEventInput(body, partial = false) {
  const out = {};
  if (!partial || body.type !== undefined) {
    if (!EVENT_TYPES.includes(body.type)) return { error: 'Unknown event type.' };
    out.type = body.type;
  }
  if (!partial || body.occurredAt !== undefined) {
    const t = Number(body.occurredAt);
    const now = Date.now();
    if (!Number.isFinite(t) || t < now - 1000 * 60 * 60 * 24 * 365 * 5 || t > now + 1000 * 60 * 60 * 24) {
      return { error: 'That time looks off. Please pick a time within the past few years.' };
    }
    out.occurred_at = Math.round(t);
  }
  if (body.pee !== undefined) out.pee = body.pee ? 1 : 0;
  if (body.poop !== undefined) out.poop = body.poop ? 1 : 0;
  if (body.note !== undefined) out.note = cleanText(body.note, 500);
  return { value: out };
}

// Dog columns without the photo bytes, so ordinary requests don't haul the image around.
const DOG_COLS = 'd.id, d.name, d.breed, d.birthday, d.goal_breaks, d.goal_hold_minutes, d.photo_type, d.photo_version, d.created_by, d.created_at';

/** All SQL in one place. `x` is the database or a transaction handle (both have all/get/run). */
const sql = {
  userByName: (x, name) => x.get('SELECT * FROM users WHERE lower(username) = lower($1)', [name]),
  userByGoogle: (x, sub) => x.get('SELECT * FROM users WHERE google_sub = $1', [sub]),
  userById: (x, id) => x.get('SELECT * FROM users WHERE id = $1', [id]),
  userByApple: (x, sub) => x.get('SELECT * FROM users WHERE apple_sub = $1', [sub]),
  insertAppleUser: async (x, sub, email, name) =>
    (await x.get('INSERT INTO users (apple_sub, email, display_name, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [sub, email, name, Date.now()])).id,
  setPassword: (x, id, username, hash) => x.run('UPDATE users SET username = $1, pass_hash = $2 WHERE id = $3 AND pass_hash IS NULL', [username, hash, id]),
  setDisplayName: (x, id, name) => x.run('UPDATE users SET display_name = $1 WHERE id = $2', [name, id]),
  setPrefs: (x, id, p) => x.run(`UPDATE users SET push_hold = COALESCE($1, push_hold), push_activity = COALESCE($2, push_activity),
                                 quiet_start = COALESCE($3, quiet_start), quiet_end = COALESCE($4, quiet_end) WHERE id = $5`,
    [p.hold ?? null, p.activity ?? null, p.quietStart ?? null, p.quietEnd ?? null, id]),

  insertAuthCode: (x, hash, userId, challenge) =>
    x.run('INSERT INTO auth_codes (code_hash, user_id, challenge, expires_at) VALUES ($1, $2, $3, $4)', [hash, userId, challenge, Date.now() + AUTH_CODE_TTL_MS]),
  // One use only: the row is deleted whether or not the verifier then matches.
  consumeAuthCode: async (x, hash) => {
    await x.run('DELETE FROM auth_codes WHERE expires_at < $1', [Date.now()]);
    return x.get('DELETE FROM auth_codes WHERE code_hash = $1 AND expires_at >= $2 RETURNING user_id, challenge', [hash, Date.now()]);
  },

  upsertDevice: (x, userId, d) =>
    x.run(`INSERT INTO devices (user_id, token, platform, environment, tz, app_version, created_at, updated_at)
           VALUES ($1, $2, 'ios', $3, $4, $5, $6, $6)
           ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment,
             tz = EXCLUDED.tz, app_version = EXCLUDED.app_version, updated_at = EXCLUDED.updated_at`,
      [userId, d.token, d.environment, d.tz, d.appVersion, Date.now()]),
  deleteDevice: (x, userId, token) => x.run('DELETE FROM devices WHERE user_id = $1 AND token = $2', [userId, token]),

  lastPotty: (x, dogId, before) => x.get(`SELECT occurred_at FROM events WHERE dog_id = $1 AND type = 'potty' AND occurred_at <= $2 ORDER BY occurred_at DESC LIMIT 1`, [dogId, before]),
  lastWater: (x, dogId, before) => x.get(`SELECT type, occurred_at FROM events WHERE dog_id = $1 AND type IN ('water_away','water_back') AND occurred_at <= $2 ORDER BY occurred_at DESC LIMIT 1`, [dogId, before]),
  countsBetween: (x, dogId, from, to) => x.all('SELECT type, COUNT(*)::int AS n FROM events WHERE dog_id = $1 AND occurred_at >= $2 AND occurred_at < $3 GROUP BY type', [dogId, from, to]),
  insertUser: async (x, username, hash) =>
    (await x.get('INSERT INTO users (username, pass_hash, created_at) VALUES ($1, $2, $3) RETURNING id', [username, hash, Date.now()])).id,
  insertGoogleUser: async (x, sub, email, name) =>
    (await x.get('INSERT INTO users (google_sub, email, display_name, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [sub, email, name, Date.now()])).id,
  linkGoogle: (x, sub, email, name, id) =>
    x.run('UPDATE users SET google_sub = $1, email = COALESCE(email, $2), display_name = COALESCE(display_name, $3) WHERE id = $4', [sub, email, name, id]),
  unlinkGoogle: (x, id) => x.run('UPDATE users SET google_sub = NULL WHERE id = $1 AND pass_hash IS NOT NULL', [id]),
  deleteUser: (x, id) => x.run('DELETE FROM users WHERE id = $1', [id]),

  insertSession: (x, th, userId, exp) => x.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [th, userId, exp]),
  sessionByHash: (x, th) => x.get('SELECT * FROM sessions WHERE token_hash = $1', [th]),
  touchSession: (x, exp, th) => x.run('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [exp, th]),
  deleteSession: (x, th) => x.run('DELETE FROM sessions WHERE token_hash = $1', [th]),

  membership: (x, userId) => x.get('SELECT * FROM dog_members WHERE user_id = $1', [userId]),
  dogById: (x, id) => x.get(`SELECT ${DOG_COLS} FROM dogs d WHERE d.id = $1`, [id]),
  dogPhoto: (x, id) => x.get('SELECT photo, photo_type FROM dogs WHERE id = $1', [id]),
  dogForUser: (x, userId) => x.get(`SELECT ${DOG_COLS} FROM dogs d JOIN dog_members m ON m.dog_id = d.id WHERE m.user_id = $1`, [userId]),
  insertDog: async (x, { name, breed, birthday, goalBreaks, goalHold }, userId) =>
    (await x.get(`INSERT INTO dogs (name, breed, birthday, goal_breaks, goal_hold_minutes, created_by, created_at)
                  VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [name, breed, birthday, goalBreaks, goalHold, userId, Date.now()])).id,
  updateDog: (x, { name, breed, birthday, goalBreaks, goalHold }, id) =>
    x.run('UPDATE dogs SET name = $1, breed = $2, birthday = $3, goal_breaks = $4, goal_hold_minutes = $5 WHERE id = $6',
      [name, breed, birthday, goalBreaks, goalHold, id]),
  deleteDog: (x, id) => x.run('DELETE FROM dogs WHERE id = $1', [id]),
  setPhoto: (x, bytes, type, id) => x.run('UPDATE dogs SET photo = $1, photo_type = $2, photo_version = photo_version + 1 WHERE id = $3', [bytes, type, id]),
  clearPhoto: (x, id) => x.run('UPDATE dogs SET photo = NULL, photo_type = NULL, photo_version = photo_version + 1 WHERE id = $1', [id]),

  members: (x, dogId) => x.all(`SELECT u.id, u.username, u.display_name, u.email, m.role, m.joined_at
                                FROM dog_members m JOIN users u ON u.id = m.user_id
                                WHERE m.dog_id = $1 ORDER BY m.role = 'owner' DESC, m.joined_at ASC`, [dogId]),
  addMember: (x, dogId, userId, role) => x.run('INSERT INTO dog_members (dog_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)', [dogId, userId, role, Date.now()]),
  removeMember: (x, dogId, userId) => x.run('DELETE FROM dog_members WHERE dog_id = $1 AND user_id = $2', [dogId, userId]),
  promoteOldest: (x, dogId) => x.run(`UPDATE dog_members SET role = 'owner'
                                      WHERE dog_id = $1 AND user_id = (SELECT user_id FROM dog_members WHERE dog_id = $1 ORDER BY joined_at ASC LIMIT 1)`, [dogId]),

  activeInvite: (x, dogId) => x.get('SELECT * FROM invites WHERE dog_id = $1 AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at DESC LIMIT 1', [dogId, Date.now()]),
  inviteByCode: (x, code, now = Date.now()) => x.get('SELECT * FROM invites WHERE code = $1 AND revoked_at IS NULL AND expires_at > $2', [code, now]),
  insertInvite: (x, code, dogId, userId) =>
    x.run('INSERT INTO invites (code, dog_id, created_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)', [code, dogId, userId, Date.now(), Date.now() + INVITE_TTL_MS]),
  revokeInvites: (x, dogId) => x.run('UPDATE invites SET revoked_at = $1 WHERE dog_id = $2 AND revoked_at IS NULL', [Date.now(), dogId]),

  eventsRange: (x, dogId, from, to) => x.all('SELECT * FROM events WHERE dog_id = $1 AND occurred_at >= $2 AND occurred_at < $3 ORDER BY occurred_at ASC, id ASC', [dogId, from, to]),
  eventById: (x, id, dogId) => x.get('SELECT * FROM events WHERE id = $1 AND dog_id = $2', [id, dogId]),
  insertEvent: (x, dogId, v, userId) =>
    x.get(`INSERT INTO events (dog_id, type, occurred_at, pee, poop, note, created_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`, [dogId, v.type, v.occurred_at, v.pee, v.poop, v.note, userId, Date.now()]),
  updateEvent: (x, e, dogId) =>
    x.get('UPDATE events SET type = $1, occurred_at = $2, pee = $3, poop = $4, note = $5 WHERE id = $6 AND dog_id = $7 RETURNING *',
      [e.type, e.occurred_at, e.pee, e.poop, e.note, e.id, dogId]),
  deleteEvent: (x, id, dogId) => x.run('DELETE FROM events WHERE id = $1 AND dog_id = $2', [id, dogId]),
};

// Postgres INTEGER is 32-bit: anything outside that range can't be a row id.
const toId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null; };

/**
 * @param db        from createDb() (db.js): async all/get/run plus tx(fn)
 * @param options   secureCookies, staticDir, google (config from googleConfig() or null), fetchImpl (tests)
 */
export function createApp(db, {
  secureCookies = false, staticDir = null, google = null, fetchImpl,
  apple = null,            // from appleConfig(): enables Sign in with Apple for the native app
  apns = null,             // from createApnsClient(): enables push notifications
  background,              // (promise) => void, e.g. waitUntil on Vercel
  cronSecret = null,       // protects /api/cron/reminders
  appScheme = 'paws',      // custom URL scheme the native app registers
  appleAppId = null,       // "TEAMID.bundle.id", served in the universal links file
  corsOrigins = ['capacitor://localhost'],
} = {}) {
  const push = createPush({ db, apns, background });
  const verifyApple = apple ? createAppleVerifier(apple, { fetchImpl }) : null;
  const cors = new Set(corsOrigins);
  const safeEqual = (a, b) => {
    const x = createHash('sha256').update(String(a)).digest();
    const y = createHash('sha256').update(String(b)).digest();
    return timingSafeEqual(x, y);
  };
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };
  const setSessionCookie = (res, token) => res.cookie(SESSION_COOKIE, token, { ...cookieOpts, maxAge: SESSION_TTL_MS });
  const isApp = (req) => req.get('x-paws-client') === 'app';
  /** Browsers get an httpOnly cookie. The native app gets the token back (to keep in the Keychain) and no cookie. */
  const startSession = async (req, res, userId) => {
    const token = newSessionToken();
    await sql.insertSession(db, hashToken(token), userId, Date.now() + SESSION_TTL_MS);
    if (isApp(req)) return token;
    setSessionCookie(res, token);
    return undefined;
  };
  const withToken = (payload, token) => (token ? { ...payload, token } : payload);

  /** Everything the client needs about the signed-in person and their pack. */
  const mePayload = async (userId) => {
    const [user, dog, m] = await Promise.all([sql.userById(db, userId), sql.dogForUser(db, userId), sql.membership(db, userId)]);
    const members = dog ? await sql.members(db, dog.id) : [];
    return {
      user: publicUser(user),
      dog: publicDog(dog),
      role: m?.role || null,
      members: members.map((r) => ({ id: r.id, name: displayName(r), username: r.username, role: r.role, joinedAt: r.joined_at })),
    };
  };

  /** Remove a user from their pack; hands ownership on, or deletes the dog if they were the last one. */
  const leavePack = async (x, userId) => {
    const m = await sql.membership(x, userId);
    if (!m) return;
    await sql.removeMember(x, m.dog_id, userId);
    const remaining = await sql.members(x, m.dog_id);
    if (!remaining.length) await sql.deleteDog(x, m.dog_id);
    else if (m.role === 'owner' && !remaining.some((r) => r.role === 'owner')) await sql.promoteOldest(x, m.dog_id);
  };

  /** Join a pack by invite code. Returns null on success, or { status, error }. */
  const acceptInvite = (userId, rawCode) => db.tx(async (x) => {
    const code = normalizeInviteCode(rawCode);
    const invite = code && await sql.inviteByCode(x, code);
    if (!invite) return { status: 404, error: 'That invite link has expired or was reset. Ask for a new one.' };
    const current = await sql.membership(x, userId);
    if (current?.dog_id === invite.dog_id) return null;
    if (current) {
      const dog = await sql.dogById(x, current.dog_id);
      return { status: 409, error: `You’re already in ${dog.name}’s pack. Leave it from Profile first, then use the invite again.` };
    }
    await sql.addMember(x, invite.dog_id, userId, 'member');
    return null;
  });

  const sendPhoto = async (res, dogId, cache) => {
    const p = await sql.dogPhoto(db, dogId);
    if (!p?.photo_type || !p.photo) return res.status(404).end();
    res.set('Content-Type', p.photo_type);
    res.set('Cache-Control', cache);
    res.send(Buffer.from(p.photo));
  };

  // --- middleware ---------------------------------------------------------
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin && cors.has(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
        'Access-Control-Allow-Headers': 'authorization, content-type, x-paws, x-paws-client',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Max-Age': '86400',
      });
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });

  app.use('/api', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // CSRF defence: state-changing API calls must come from our own JS (custom header).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-paws') !== '1') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const bearer = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
    const token = bearer || parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const th = hashToken(token);
      const s = await sql.sessionByHash(db, th);
      if (s && s.expires_at > Date.now()) {
        req.userId = s.user_id;
        req.tokenHash = th;
        if (s.expires_at - Date.now() < SESSION_TTL_MS - 1000 * 60 * 60 * 24) {
          await sql.touchSession(db, Date.now() + SESSION_TTL_MS, th);
          if (!bearer) setSessionCookie(res, token);
        }
      }
    }
    next();
  });

  const requireAuth = (req, res, next) => {
    if (!req.userId) return res.status(401).json({ error: 'Please sign in.' });
    next();
  };
  const requireDog = async (req, res, next) => {
    const [dog, m] = await Promise.all([sql.dogForUser(db, req.userId), sql.membership(db, req.userId)]);
    if (!dog || !m) return res.status(409).json({ error: 'Set up your pup or join a pack first.' });
    req.dog = dog;
    req.role = m.role;
    next();
  };

  const json = express.json({ limit: '64kb' });
  const authLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
  const inviteLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 60 });

  app.get('/api/config', (req, res) => res.json({ google: !!google, apple: !!apple }));

  app.get('/api/health', async (req, res) => {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true });
  });

  // --- password auth -------------------------------------------------------
  app.post('/api/auth/register', authLimit, json, async (req, res) => {
    const { username, password, invite } = req.body || {};
    const err = validateCredentials(username, password);
    if (err) return res.status(400).json({ error: err });
    const u = username.trim();
    if (await sql.userByName(db, u)) return res.status(409).json({ error: 'That username is taken.' });
    const hash = await hashPassword(password);
    let id;
    try {
      id = await sql.insertUser(db, u, hash);
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'That username is taken.' });
      throw e;
    }
    const token = await startSession(req, res, id);
    const inviteError = (invite && (await acceptInvite(id, invite))?.error) || null;
    res.status(201).json(withToken({ ...(await mePayload(id)), inviteError }, token));
  });

  app.post('/api/auth/login', authLimit, json, async (req, res) => {
    const { username, password, invite } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const user = await sql.userByName(db, username.trim());
    const ok = user?.pass_hash
      ? await verifyPassword(password, user.pass_hash)
      : (await hashPassword(password), false); // keep timing similar for unknown users
    if (!ok) return res.status(401).json({ error: 'Incorrect username or password.' });
    const token = await startSession(req, res, user.id);
    const inviteError = (invite && (await acceptInvite(user.id, invite))?.error) || null;
    res.json(withToken({ ...(await mePayload(user.id)), inviteError }, token));
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (req.tokenHash) await sql.deleteSession(db, req.tokenHash);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // --- Google sign-in --------------------------------------------------------
  app.get('/api/auth/google/start', authLimit, (req, res) => {
    if (!google) return res.redirect(302, '/?auth_error=' + encodeURIComponent('Google sign-in isn’t set up on this server.'));
    if (google.canonicalHost && req.get('host') !== google.canonicalHost) {
      return res.redirect(302, google.publicUrl + req.originalUrl);
    }
    const mode = req.query.mode === 'link' ? 'link' : 'login';
    const invite = normalizeInviteCode(req.query.invite);
    // From the native app: no cookie session. The app proves it started the flow with a PKCE-style challenge.
    let appChallenge = null;
    if (req.query.client === 'app') {
      appChallenge = String(req.query.challenge || '');
      if (mode === 'link' || !/^[A-Za-z0-9_-]{43}$/.test(appChallenge)) return res.status(400).json({ error: 'Bad request.' });
    }
    if (mode === 'link' && !req.userId) return res.redirect(302, '/');
    const { url, cookie } = beginGoogleAuth(google, req, { mode, invite, appChallenge });
    res.cookie(OAUTH_COOKIE, cookie, { ...cookieOpts, maxAge: 10 * 60 * 1000, path: '/api/auth/google' });
    res.redirect(302, url);
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const saved = readOAuthCookie(parseCookies(req.headers.cookie)[OAUTH_COOKIE]);
    const toApp = (params) => res.redirect(302, `${appScheme}://auth?${new URLSearchParams(params)}`);
    const fail = (msg, to = '/') => (saved?.appChallenge
      ? toApp({ error: msg })
      : res.redirect(302, `${to}?auth_error=${encodeURIComponent(msg)}`));
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    if (!google) return fail('Google sign-in isn’t set up on this server.');
    if (req.query.error) return fail(req.query.error === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed. Please try again.');
    if (!saved || !req.query.state || saved.state !== req.query.state || Date.now() - saved.t > 10 * 60 * 1000) {
      return fail('Your Google sign-in timed out. Please try again.');
    }
    let who;
    try {
      who = await finishGoogleAuth(google, req, { code: String(req.query.code || ''), saved, fetchImpl });
    } catch (e) {
      return fail(e.message);
    }

    if (saved.mode === 'link') {
      if (!req.userId) return fail('Please sign in first.');
      const other = await sql.userByGoogle(db, who.sub);
      if (other && other.id !== req.userId) return fail('That Google account is already used by another Paws login.', '/#profile');
      await sql.linkGoogle(db, who.sub, who.email, who.name, req.userId);
      return res.redirect(302, '/?notice=google_linked#profile');
    }

    let user = await sql.userByGoogle(db, who.sub);
    if (!user) {
      try {
        user = await sql.userById(db, await sql.insertGoogleUser(db, who.sub, who.email, who.name));
      } catch (e) {
        if (e.code !== '23505') throw e; // a double-tapped callback created it a moment ago
        user = await sql.userByGoogle(db, who.sub);
      }
    }
    const inviteError = saved.invite ? (await acceptInvite(user.id, saved.invite))?.error : null;
    if (saved.appChallenge) {
      // Hand the app a one-time code (not the session); it redeems it with its secret verifier.
      const code = randomBytes(24).toString('base64url');
      await sql.insertAuthCode(db, hashToken(code), user.id, saved.appChallenge);
      return toApp({ code, ...(inviteError ? { invite_error: inviteError } : {}) });
    }
    await startSession(req, res, user.id);
    res.redirect(302, inviteError ? `/?auth_error=${encodeURIComponent(inviteError)}` : '/');
  });

  app.delete('/api/auth/google', requireAuth, async (req, res) => {
    const info = await sql.unlinkGoogle(db, req.userId);
    if (!info.changes) return res.status(400).json({ error: 'Set a password before disconnecting Google, or you won’t be able to sign in.' });
    res.json(await mePayload(req.userId));
  });

  // --- native app sign-in ------------------------------------------------------
  app.post('/api/auth/exchange', authLimit, json, async (req, res) => {
    const { code, verifier } = req.body || {};
    if (typeof code !== 'string' || typeof verifier !== 'string' || verifier.length < 43 || verifier.length > 128) {
      return res.status(400).json({ error: 'Bad request.' });
    }
    const row = await sql.consumeAuthCode(db, hashToken(code));
    const expected = createHash('sha256').update(verifier).digest('base64url');
    if (!row || !safeEqual(row.challenge, expected)) return res.status(401).json({ error: 'That sign-in expired. Please try again.' });
    const token = await startSession(req, res, row.user_id);
    res.json(withToken(await mePayload(row.user_id), token));
  });

  app.post('/api/auth/apple', authLimit, json, async (req, res) => {
    if (!verifyApple) return res.status(404).json({ error: 'Sign in with Apple isn’t set up on this server.' });
    const { identityToken, rawNonce, fullName, invite } = req.body || {};
    if (typeof identityToken !== 'string' || typeof rawNonce !== 'string' || rawNonce.length < 16) {
      return res.status(400).json({ error: 'Bad request.' });
    }
    let who;
    try { who = await verifyApple(identityToken, rawNonce); } catch { return res.status(401).json({ error: 'Sign in with Apple could not be verified.' }); }
    let user = await sql.userByApple(db, who.sub);
    if (!user) {
      // Apple shares the name only the first time, so keep it now.
      const name = cleanText([fullName?.givenName, fullName?.familyName].filter((v) => typeof v === 'string').join(' '), 60);
      try {
        user = await sql.userById(db, await sql.insertAppleUser(db, who.sub, who.email, name));
      } catch (e) {
        if (e.code !== '23505') throw e; // a double-tapped request created it a moment ago
        user = await sql.userByApple(db, who.sub);
      }
    }
    const token = await startSession(req, res, user.id);
    const inviteError = (invite && (await acceptInvite(user.id, invite))?.error) || null;
    res.json(withToken({ ...(await mePayload(user.id)), inviteError }, token));
  });

  // Lets an Apple- or Google-only account add a username and password, so it can sign in on the web too.
  app.put('/api/auth/password', requireAuth, authLimit, json, async (req, res) => {
    const user = await sql.userById(db, req.userId);
    if (user.pass_hash) return res.status(409).json({ error: 'This login already has a password.' });
    const { username, password } = req.body || {};
    const err = validateCredentials(username, password);
    if (err) return res.status(400).json({ error: err });
    const u = username.trim();
    if (await sql.userByName(db, u)) return res.status(409).json({ error: 'That username is taken.' });
    try {
      await sql.setPassword(db, req.userId, u, await hashPassword(password));
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'That username is taken.' });
      throw e;
    }
    res.json(await mePayload(req.userId));
  });

  // --- me ---------------------------------------------------------------------
  app.get('/api/me', async (req, res) => {
    const user = req.userId ? await sql.userById(db, req.userId) : null;
    if (!user) return res.json({ user: null, dog: null, members: [] });
    res.json(await mePayload(req.userId));
  });

  app.delete('/api/me', requireAuth, async (req, res) => {
    await db.tx(async (x) => { await leavePack(x, req.userId); await sql.deleteUser(x, req.userId); });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.patch('/api/me', requireAuth, json, async (req, res) => {
    const name = cleanText(req.body?.displayName, 40);
    if (!name) return res.status(400).json({ error: 'Please enter a name.' });
    await sql.setDisplayName(db, req.userId, name);
    res.json(await mePayload(req.userId));
  });

  app.put('/api/me/notifications', requireAuth, json, async (req, res) => {
    const b = req.body || {};
    const hour = (v) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : undefined);
    const bool = (v) => (typeof v === 'boolean' ? v : undefined);
    await sql.setPrefs(db, req.userId, { hold: bool(b.hold), activity: bool(b.activity), quietStart: hour(b.quietStart), quietEnd: hour(b.quietEnd) });
    res.json(await mePayload(req.userId));
  });

  // The app registers its APNs token here (on sign-in and whenever it changes).
  app.put('/api/devices', requireAuth, json, async (req, res) => {
    const { token, environment, tz, appVersion } = req.body || {};
    if (typeof token !== 'string' || !/^[0-9a-fA-F]{32,200}$/.test(token)) return res.status(400).json({ error: 'Bad request.' });
    await sql.upsertDevice(db, req.userId, {
      token: token.toLowerCase(),
      environment: environment === 'sandbox' ? 'sandbox' : 'production',
      tz: isValidTz(tz) ? tz : null,
      appVersion: cleanText(appVersion, 20),
    });
    res.json({ ok: true });
  });

  app.delete('/api/devices/:token', requireAuth, async (req, res) => {
    await sql.deleteDevice(db, req.userId, String(req.params.token).toLowerCase());
    res.json({ ok: true });
  });

  // --- dog profile ----------------------------------------------------------
  app.put('/api/dog', requireAuth, json, async (req, res) => {
    const b = req.body || {};
    const name = cleanText(b.name, 40);
    if (!name) return res.status(400).json({ error: 'Your pup needs a name.' });
    const fields = {
      name,
      breed: cleanText(b.breed, 60),
      birthday: b.birthday && /^\d{4}-\d{2}-\d{2}$/.test(b.birthday) ? b.birthday : null,
      goalBreaks: Math.min(12, Math.max(1, Math.round(Number(b.goalBreaks) || 3))),
      goalHold: Math.min(16 * 60, Math.max(30, Math.round(Number(b.goalHoldMinutes) || 360))),
    };
    await db.tx(async (x) => {
      const existing = await sql.dogForUser(x, req.userId);
      if (existing) await sql.updateDog(x, fields, existing.id);
      else await sql.addMember(x, await sql.insertDog(x, fields, req.userId), req.userId, 'owner');
    });
    const saved = await sql.dogForUser(db, req.userId);
    await push.scheduleReminder(db, saved.id);
    res.json({ dog: publicDog(saved) });
  });

  app.put('/api/dog/photo', requireAuth, requireDog,
    express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES }),
    async (req, res) => {
      const type = (req.get('content-type') || '').split(';')[0].trim();
      if (!PHOTO_TYPES.has(type) || !Buffer.isBuffer(req.body) || req.body.length < 100) {
        return res.status(400).json({ error: 'Please upload a JPEG, PNG or WebP image.' });
      }
      await sql.setPhoto(db, req.body, type, req.dog.id);
      res.json({ dog: publicDog(await sql.dogById(db, req.dog.id)) });
    });

  app.delete('/api/dog/photo', requireAuth, requireDog, async (req, res) => {
    await sql.clearPhoto(db, req.dog.id);
    res.json({ dog: publicDog(await sql.dogById(db, req.dog.id)) });
  });

  app.get('/api/dog/photo', requireAuth, requireDog, (req, res) =>
    sendPhoto(res, req.dog.id, 'private, max-age=31536000, immutable'));

  // --- pack -------------------------------------------------------------------
  const invitePayload = (inv) => (inv ? { code: inv.code, expiresAt: inv.expires_at } : null);

  app.get('/api/pack/invite', requireAuth, requireDog, async (req, res) => {
    res.json({ invite: invitePayload(await sql.activeInvite(db, req.dog.id)) });
  });

  app.post('/api/pack/invite', requireAuth, requireDog, async (req, res) => {
    const invite = await db.tx(async (x) => {
      await sql.revokeInvites(x, req.dog.id);
      let code;
      do { code = newInviteCode(); } while (await sql.inviteByCode(x, code, 0));
      await sql.insertInvite(x, code, req.dog.id, req.userId);
      return sql.inviteByCode(x, code);
    });
    res.status(201).json({ invite: invitePayload(invite) });
  });

  app.delete('/api/pack/invite', requireAuth, requireDog, async (req, res) => {
    await sql.revokeInvites(db, req.dog.id);
    res.json({ invite: null });
  });

  app.delete('/api/pack/members/:userId', requireAuth, requireDog, async (req, res) => {
    const target = toId(req.params.userId);
    if (req.role !== 'owner') return res.status(403).json({ error: 'Only the pack owner can remove people.' });
    if (target === req.userId) return res.status(400).json({ error: 'Use “Leave pack” to remove yourself.' });
    const info = target ? await sql.removeMember(db, req.dog.id, target) : { changes: 0 };
    if (!info.changes) return res.status(404).json({ error: 'That person isn’t in this pack.' });
    res.json(await mePayload(req.userId));
  });

  app.post('/api/pack/leave', requireAuth, requireDog, async (req, res) => {
    await db.tx((x) => leavePack(x, req.userId));
    res.json(await mePayload(req.userId));
  });

  // Public invite preview (the code itself is the secret). Rate limited against guessing.
  app.get('/api/invites/:code', inviteLimit, async (req, res) => {
    const code = normalizeInviteCode(req.params.code);
    const inv = code && await sql.inviteByCode(db, code);
    if (!inv) return res.status(404).json({ error: 'That invite link has expired or was reset. Ask for a new one.' });
    const [dog, inviter] = await Promise.all([
      sql.dogById(db, inv.dog_id),
      inv.created_by ? sql.userById(db, inv.created_by) : null,
    ]);
    res.json({
      code,
      dogName: dog.name,
      breed: dog.breed,
      hasPhoto: !!dog.photo_type,
      photoVersion: dog.photo_version,
      invitedBy: inviter ? displayName(inviter) : null,
      memberCount: (await sql.members(db, dog.id)).length,
    });
  });

  app.get('/api/invites/:code/photo', inviteLimit, async (req, res) => {
    const code = normalizeInviteCode(req.params.code);
    const inv = code && await sql.inviteByCode(db, code);
    if (!inv) return res.status(404).end();
    await sendPhoto(res, inv.dog_id, 'private, max-age=3600');
  });

  app.post('/api/invites/:code/accept', requireAuth, async (req, res) => {
    const err = await acceptInvite(req.userId, req.params.code);
    if (err) return res.status(err.status).json({ error: err.error });
    res.json(await mePayload(req.userId));
  });

  // --- events ---------------------------------------------------------------
  app.get('/api/events', requireAuth, requireDog, async (req, res) => {
    const to = Number(req.query.to) || Date.now() + 1000 * 60 * 60 * 24;
    const from = Number(req.query.from) || to - 1000 * 60 * 60 * 24 * 90;
    res.json({ events: (await sql.eventsRange(db, req.dog.id, Math.round(from), Math.round(to))).map(publicEvent) });
  });

  app.post('/api/events', requireAuth, requireDog, json, async (req, res) => {
    const { value, error } = validateEventInput(req.body || {});
    if (error) return res.status(400).json({ error });
    const hasPP = value.type === 'potty' || value.type === 'accident';
    if (hasPP && !value.pee && !value.poop) return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    const row = await sql.insertEvent(db, req.dog.id, {
      ...value, pee: hasPP ? value.pee || 0 : 0, poop: hasPP ? value.poop || 0 : 0, note: value.note ?? null,
    }, req.userId);
    await push.scheduleReminder(db, req.dog.id);
    push.notifyActivity({ dog: req.dog, event: { id: row.id, type: row.type, pee: !!row.pee, poop: !!row.poop }, actorId: req.userId });
    res.status(201).json({ event: publicEvent(row) });
  });

  app.patch('/api/events/:id', requireAuth, requireDog, json, async (req, res) => {
    const id = toId(req.params.id);
    const existing = id && await sql.eventById(db, id, req.dog.id);
    if (!existing) return res.status(404).json({ error: 'Not found.' });
    const { value, error } = validateEventInput(req.body || {}, true);
    if (error) return res.status(400).json({ error });
    const merged = { ...existing, ...value };
    const hasPP = merged.type === 'potty' || merged.type === 'accident';
    if (hasPP && !merged.pee && !merged.poop) return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    if (!hasPP) { merged.pee = 0; merged.poop = 0; }
    const updated = await sql.updateEvent(db, merged, req.dog.id);
    await push.scheduleReminder(db, req.dog.id);
    res.json({ event: publicEvent(updated) });
  });

  app.delete('/api/events/:id', requireAuth, requireDog, async (req, res) => {
    const id = toId(req.params.id);
    const info = id ? await sql.deleteEvent(db, id, req.dog.id) : { changes: 0 };
    if (!info.changes) return res.status(404).json({ error: 'Not found.' });
    await push.scheduleReminder(db, req.dog.id);
    res.json({ ok: true });
  });

  // --- widget -----------------------------------------------------------------
  // One small, cheap call for the Home Screen widget (and any future Live Activity).
  // The widget counts up from lastPottyAt itself, so it stays correct between refreshes.
  app.get('/api/widget', requireAuth, requireDog, async (req, res) => {
    const now = Date.now();
    const tz = isValidTz(req.query.tz) ? req.query.tz : 'UTC';
    const dayStart = startOfDayInTz(now, tz);
    const [last, water, counts] = await Promise.all([
      sql.lastPotty(db, req.dog.id, now),
      sql.lastWater(db, req.dog.id, now),
      sql.countsBetween(db, req.dog.id, dayStart, now + 1),
    ]);
    const n = (type) => counts.find((c) => c.type === type)?.n || 0;
    const goalHoldMs = req.dog.goal_hold_minutes * 60_000;
    res.json({
      now,
      dog: { name: req.dog.name, goalBreaks: req.dog.goal_breaks, goalHoldMinutes: req.dog.goal_hold_minutes, hasPhoto: !!req.dog.photo_type, photoVersion: req.dog.photo_version },
      lastPottyAt: last?.occurred_at ?? null,
      goalReachedAt: last ? last.occurred_at + goalHoldMs : null,
      today: { breaks: n('potty'), accidents: n('accident'), meals: n('meal') },
      water: { away: water?.type === 'water_away', since: water?.type === 'water_away' ? water.occurred_at : null },
    });
  });

  // --- scheduled jobs -----------------------------------------------------------
  // Hit about once a minute by Vercel Cron or any pinger, with  Authorization: Bearer <CRON_SECRET>.
  app.get('/api/cron/reminders', async (req, res) => {
    if (!cronSecret) return res.status(503).json({ error: 'Reminders aren’t configured.' });
    const given = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1] || '';
    if (!safeEqual(given, cronSecret)) return res.status(401).json({ error: 'Unauthorized.' });
    res.json(await push.dispatchDue());
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // JSON error handler (body too large, bad JSON, database down, etc.)
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({
      error: status === 413 ? 'That file is too large.' : status < 500 ? 'Bad request.' : 'Something went wrong.',
    });
  });

  // Lets invite links (/join/CODE) open the iOS app when it's installed.
  app.get('/.well-known/apple-app-site-association', (req, res) => {
    if (!appleAppId) return res.status(404).end();
    res.type('application/json').send(JSON.stringify({ applinks: { details: [{ appIDs: [appleAppId], components: [{ '/': '/join/*' }] }] } }));
  });

  // --- static frontend (self-hosted only; on Vercel the CDN serves dist/) -----
  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir, {
      index: false,
      setHeaders(res, path) {
        if (path.includes(`${join('assets', '')}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(join(staticDir, 'index.html')));
  }

  return app;
}
