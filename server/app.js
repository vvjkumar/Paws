import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import {
  SESSION_COOKIE, SESSION_TTL_MS, hashPassword, verifyPassword, newSessionToken,
  hashToken, validateCredentials, rateLimiter,
} from './auth.js';
import { EVENT_TYPES } from './db.js';
import { OAUTH_COOKIE, beginGoogleAuth, finishGoogleAuth, readOAuthCookie } from './google.js';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;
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
export function createApp(db, { secureCookies = false, staticDir = null, google = null, fetchImpl } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };
  const setSessionCookie = (res, token) => res.cookie(SESSION_COOKIE, token, { ...cookieOpts, maxAge: SESSION_TTL_MS });
  const startSession = async (res, userId) => {
    const token = newSessionToken();
    await sql.insertSession(db, hashToken(token), userId, Date.now() + SESSION_TTL_MS);
    setSessionCookie(res, token);
  };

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
  app.use('/api', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // CSRF defence: state-changing API calls must come from our own JS (custom header).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-paws') !== '1') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const th = hashToken(token);
      const s = await sql.sessionByHash(db, th);
      if (s && s.expires_at > Date.now()) {
        req.userId = s.user_id;
        req.tokenHash = th;
        if (s.expires_at - Date.now() < SESSION_TTL_MS - 1000 * 60 * 60 * 24) {
          await sql.touchSession(db, Date.now() + SESSION_TTL_MS, th);
          setSessionCookie(res, token);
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

  app.get('/api/config', (req, res) => res.json({ google: !!google }));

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
    await startSession(res, id);
    const inviteError = (invite && (await acceptInvite(id, invite))?.error) || null;
    res.status(201).json({ ...(await mePayload(id)), inviteError });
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
    await startSession(res, user.id);
    const inviteError = (invite && (await acceptInvite(user.id, invite))?.error) || null;
    res.json({ ...(await mePayload(user.id)), inviteError });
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
    if (mode === 'link' && !req.userId) return res.redirect(302, '/');
    const invite = normalizeInviteCode(req.query.invite);
    const { url, cookie } = beginGoogleAuth(google, req, { mode, invite });
    res.cookie(OAUTH_COOKIE, cookie, { ...cookieOpts, maxAge: 10 * 60 * 1000, path: '/api/auth/google' });
    res.redirect(302, url);
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const fail = (msg, to = '/') => res.redirect(302, `${to}?auth_error=${encodeURIComponent(msg)}`);
    const saved = readOAuthCookie(parseCookies(req.headers.cookie)[OAUTH_COOKIE]);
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
    await startSession(res, user.id);
    const inviteError = saved.invite ? (await acceptInvite(user.id, saved.invite))?.error : null;
    res.redirect(302, inviteError ? `/?auth_error=${encodeURIComponent(inviteError)}` : '/');
  });

  app.delete('/api/auth/google', requireAuth, async (req, res) => {
    const info = await sql.unlinkGoogle(db, req.userId);
    if (!info.changes) return res.status(400).json({ error: 'Set a password before disconnecting Google, or you won’t be able to sign in.' });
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
    res.json({ dog: publicDog(await sql.dogForUser(db, req.userId)) });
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
    res.json({ event: publicEvent(await sql.updateEvent(db, merged, req.dog.id)) });
  });

  app.delete('/api/events/:id', requireAuth, requireDog, async (req, res) => {
    const id = toId(req.params.id);
    const info = id ? await sql.deleteEvent(db, id, req.dog.id) : { changes: 0 };
    if (!info.changes) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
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
