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

/**
 * @param db        node:sqlite DatabaseSync
 * @param options   secureCookies, staticDir, google (config from googleConfig() or null), fetchImpl (tests)
 */
export function createApp(db, { secureCookies = false, staticDir = null, google = null, fetchImpl } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const q = {
    userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
    userByGoogle: db.prepare('SELECT * FROM users WHERE google_sub = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertUser: db.prepare('INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)'),
    insertGoogleUser: db.prepare('INSERT INTO users (google_sub, email, display_name, created_at) VALUES (?, ?, ?, ?)'),
    linkGoogle: db.prepare('UPDATE users SET google_sub = ?, email = COALESCE(email, ?), display_name = COALESCE(display_name, ?) WHERE id = ?'),
    unlinkGoogle: db.prepare('UPDATE users SET google_sub = NULL WHERE id = ? AND pass_hash IS NOT NULL'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),

    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionByHash: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
    touchSession: db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),

    membership: db.prepare('SELECT * FROM dog_members WHERE user_id = ?'),
    dogById: db.prepare('SELECT * FROM dogs WHERE id = ?'),
    dogForUser: db.prepare('SELECT d.* FROM dogs d JOIN dog_members m ON m.dog_id = d.id WHERE m.user_id = ?'),
    insertDog: db.prepare(`INSERT INTO dogs (name, breed, birthday, goal_breaks, goal_hold_minutes, created_by, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?)`),
    updateDog: db.prepare('UPDATE dogs SET name = ?, breed = ?, birthday = ?, goal_breaks = ?, goal_hold_minutes = ? WHERE id = ?'),
    deleteDog: db.prepare('DELETE FROM dogs WHERE id = ?'),
    setPhoto: db.prepare('UPDATE dogs SET photo = ?, photo_type = ?, photo_version = photo_version + 1 WHERE id = ?'),
    clearPhoto: db.prepare('UPDATE dogs SET photo = NULL, photo_type = NULL, photo_version = photo_version + 1 WHERE id = ?'),

    members: db.prepare(`SELECT u.id, u.username, u.display_name, u.email, m.role, m.joined_at
                         FROM dog_members m JOIN users u ON u.id = m.user_id
                         WHERE m.dog_id = ? ORDER BY m.role = 'owner' DESC, m.joined_at ASC`),
    addMember: db.prepare('INSERT INTO dog_members (dog_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'),
    removeMember: db.prepare('DELETE FROM dog_members WHERE dog_id = ? AND user_id = ?'),
    promoteOldest: db.prepare(`UPDATE dog_members SET role = 'owner'
                               WHERE dog_id = ? AND user_id = (SELECT user_id FROM dog_members WHERE dog_id = ? ORDER BY joined_at ASC LIMIT 1)`),

    activeInvite: db.prepare('SELECT * FROM invites WHERE dog_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1'),
    inviteByCode: db.prepare('SELECT * FROM invites WHERE code = ? AND revoked_at IS NULL AND expires_at > ?'),
    insertInvite: db.prepare('INSERT INTO invites (code, dog_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
    revokeInvites: db.prepare('UPDATE invites SET revoked_at = ? WHERE dog_id = ? AND revoked_at IS NULL'),

    eventsRange: db.prepare('SELECT * FROM events WHERE dog_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at ASC'),
    eventById: db.prepare('SELECT * FROM events WHERE id = ? AND dog_id = ?'),
    insertEvent: db.prepare(`INSERT INTO events (dog_id, type, occurred_at, pee, poop, note, created_by, created_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    updateEvent: db.prepare('UPDATE events SET type = ?, occurred_at = ?, pee = ?, poop = ?, note = ? WHERE id = ? AND dog_id = ?'),
    deleteEvent: db.prepare('DELETE FROM events WHERE id = ? AND dog_id = ?'),
  };

  q.purgeSessions.run(Date.now());

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE;');
    try { const r = fn(); db.exec('COMMIT;'); return r; } catch (e) { db.exec('ROLLBACK;'); throw e; }
  };

  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };
  const setSessionCookie = (res, token) => res.cookie(SESSION_COOKIE, token, { ...cookieOpts, maxAge: SESSION_TTL_MS });
  const startSession = (res, userId) => {
    const token = newSessionToken();
    q.insertSession.run(hashToken(token), userId, Date.now() + SESSION_TTL_MS);
    setSessionCookie(res, token);
  };

  /** Everything the client needs about the signed-in person and their pack. */
  const mePayload = (userId) => {
    const user = q.userById.get(userId);
    const dog = q.dogForUser.get(userId);
    const m = q.membership.get(userId);
    return {
      user: publicUser(user),
      dog: publicDog(dog),
      role: m?.role || null,
      members: dog ? q.members.all(dog.id).map((r) => ({
        id: r.id, name: displayName(r), username: r.username, role: r.role, joinedAt: r.joined_at,
      })) : [],
    };
  };

  /** Remove a user from their pack; hands ownership on, or deletes the dog if they were the last one. */
  const leavePack = (userId) => {
    const m = q.membership.get(userId);
    if (!m) return;
    q.removeMember.run(m.dog_id, userId);
    const remaining = q.members.all(m.dog_id);
    if (!remaining.length) q.deleteDog.run(m.dog_id);
    else if (m.role === 'owner' && !remaining.some((r) => r.role === 'owner')) q.promoteOldest.run(m.dog_id, m.dog_id);
  };

  /** Join a pack by invite code. Returns an error string or null. */
  const acceptInvite = (userId, rawCode) => {
    const code = normalizeInviteCode(rawCode);
    const invite = code && q.inviteByCode.get(code, Date.now());
    if (!invite) return { status: 404, error: 'That invite link has expired or was reset. Ask for a new one.' };
    const current = q.membership.get(userId);
    if (current?.dog_id === invite.dog_id) return null;
    if (current) {
      const dog = q.dogById.get(current.dog_id);
      return { status: 409, error: `You’re already in ${dog.name}’s pack. Leave it from Profile first, then use the invite again.` };
    }
    q.addMember.run(invite.dog_id, userId, 'member', Date.now());
    return null;
  };

  // --- middleware ---------------------------------------------------------
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // CSRF defence: state-changing API calls must come from our own JS (custom header).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-paws') !== '1') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const th = hashToken(token);
      const s = q.sessionByHash.get(th);
      if (s && s.expires_at > Date.now()) {
        req.userId = s.user_id;
        req.tokenHash = th;
        if (s.expires_at - Date.now() < SESSION_TTL_MS - 1000 * 60 * 60 * 24) {
          q.touchSession.run(Date.now() + SESSION_TTL_MS, th);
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
  const requireDog = (req, res, next) => {
    const dog = q.dogForUser.get(req.userId);
    if (!dog) return res.status(409).json({ error: 'Set up your pup or join a pack first.' });
    req.dog = dog;
    req.role = q.membership.get(req.userId).role;
    next();
  };

  const json = express.json({ limit: '64kb' });
  const authLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
  const inviteLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 60 });

  app.get('/api/config', (req, res) => res.json({ google: !!google }));

  // --- password auth -------------------------------------------------------
  app.post('/api/auth/register', authLimit, json, async (req, res) => {
    const { username, password, invite } = req.body || {};
    const err = validateCredentials(username, password);
    if (err) return res.status(400).json({ error: err });
    const u = username.trim();
    if (q.userByName.get(u)) return res.status(409).json({ error: 'That username is taken.' });
    const hash = await hashPassword(password);
    let id;
    try {
      id = Number(q.insertUser.run(u, hash, Date.now()).lastInsertRowid);
    } catch {
      return res.status(409).json({ error: 'That username is taken.' });
    }
    startSession(res, id);
    const inviteError = (invite && acceptInvite(id, invite)?.error) || null;
    res.status(201).json({ ...mePayload(id), inviteError });
  });

  app.post('/api/auth/login', authLimit, json, async (req, res) => {
    const { username, password, invite } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const user = q.userByName.get(username.trim());
    const ok = user?.pass_hash
      ? await verifyPassword(password, user.pass_hash)
      : (await hashPassword(password), false); // keep timing similar for unknown users
    if (!ok) return res.status(401).json({ error: 'Incorrect username or password.' });
    startSession(res, user.id);
    const inviteError = (invite && acceptInvite(user.id, invite)?.error) || null;
    res.json({ ...mePayload(user.id), inviteError });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (req.tokenHash) q.deleteSession.run(req.tokenHash);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // --- Google sign-in --------------------------------------------------------
  app.get('/api/auth/google/start', authLimit, (req, res) => {
    if (!google) return res.redirect(302, '/?auth_error=' + encodeURIComponent('Google sign-in isn’t set up on this server.'));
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
      const other = q.userByGoogle.get(who.sub);
      if (other && other.id !== req.userId) return fail('That Google account is already used by another Paws login.', '/#profile');
      q.linkGoogle.run(who.sub, who.email, who.name, req.userId);
      return res.redirect(302, '/?notice=google_linked#profile');
    }

    let user = q.userByGoogle.get(who.sub);
    if (!user) {
      const id = Number(q.insertGoogleUser.run(who.sub, who.email, who.name, Date.now()).lastInsertRowid);
      user = q.userById.get(id);
    }
    startSession(res, user.id);
    const inviteError = saved.invite ? acceptInvite(user.id, saved.invite)?.error : null;
    res.redirect(302, inviteError ? `/?auth_error=${encodeURIComponent(inviteError)}` : '/');
  });

  app.delete('/api/auth/google', requireAuth, (req, res) => {
    const info = q.unlinkGoogle.run(req.userId);
    if (!info.changes) return res.status(400).json({ error: 'Set a password before disconnecting Google, or you won’t be able to sign in.' });
    res.json(mePayload(req.userId));
  });

  // --- me ---------------------------------------------------------------------
  app.get('/api/me', (req, res) => {
    const user = req.userId ? q.userById.get(req.userId) : null;
    if (!user) return res.json({ user: null, dog: null, members: [] });
    res.json(mePayload(req.userId));
  });

  app.delete('/api/me', requireAuth, (req, res) => {
    tx(() => { leavePack(req.userId); q.deleteUser.run(req.userId); });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  // --- dog profile ----------------------------------------------------------
  app.put('/api/dog', requireAuth, json, (req, res) => {
    const b = req.body || {};
    const name = cleanText(b.name, 40);
    if (!name) return res.status(400).json({ error: 'Your pup needs a name.' });
    const breed = cleanText(b.breed, 60);
    const birthday = b.birthday && /^\d{4}-\d{2}-\d{2}$/.test(b.birthday) ? b.birthday : null;
    const goalBreaks = Math.min(12, Math.max(1, Math.round(Number(b.goalBreaks) || 3)));
    const goalHold = Math.min(16 * 60, Math.max(30, Math.round(Number(b.goalHoldMinutes) || 360)));
    tx(() => {
      const existing = q.dogForUser.get(req.userId);
      if (existing) q.updateDog.run(name, breed, birthday, goalBreaks, goalHold, existing.id);
      else {
        const dogId = Number(q.insertDog.run(name, breed, birthday, goalBreaks, goalHold, req.userId, Date.now()).lastInsertRowid);
        q.addMember.run(dogId, req.userId, 'owner', Date.now());
      }
    });
    res.json({ dog: publicDog(q.dogForUser.get(req.userId)) });
  });

  app.put('/api/dog/photo', requireAuth, requireDog,
    express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES }),
    (req, res) => {
      const type = (req.get('content-type') || '').split(';')[0].trim();
      if (!PHOTO_TYPES.has(type) || !Buffer.isBuffer(req.body) || req.body.length < 100) {
        return res.status(400).json({ error: 'Please upload a JPEG, PNG or WebP image.' });
      }
      q.setPhoto.run(req.body, type, req.dog.id);
      res.json({ dog: publicDog(q.dogById.get(req.dog.id)) });
    });

  app.delete('/api/dog/photo', requireAuth, requireDog, (req, res) => {
    q.clearPhoto.run(req.dog.id);
    res.json({ dog: publicDog(q.dogById.get(req.dog.id)) });
  });

  app.get('/api/dog/photo', requireAuth, requireDog, (req, res) => {
    if (!req.dog.photo_type) return res.status(404).end();
    res.set('Content-Type', req.dog.photo_type);
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(Buffer.from(req.dog.photo));
  });

  // --- pack -------------------------------------------------------------------
  const invitePayload = (inv) => (inv ? { code: inv.code, expiresAt: inv.expires_at } : null);

  app.get('/api/pack/invite', requireAuth, requireDog, (req, res) => {
    res.json({ invite: invitePayload(q.activeInvite.get(req.dog.id, Date.now())) });
  });

  app.post('/api/pack/invite', requireAuth, requireDog, (req, res) => {
    const invite = tx(() => {
      q.revokeInvites.run(Date.now(), req.dog.id);
      let code;
      do { code = newInviteCode(); } while (q.inviteByCode.get(code, 0));
      q.insertInvite.run(code, req.dog.id, req.userId, Date.now(), Date.now() + INVITE_TTL_MS);
      return q.inviteByCode.get(code, Date.now());
    });
    res.status(201).json({ invite: invitePayload(invite) });
  });

  app.delete('/api/pack/invite', requireAuth, requireDog, (req, res) => {
    q.revokeInvites.run(Date.now(), req.dog.id);
    res.json({ invite: null });
  });

  app.delete('/api/pack/members/:userId', requireAuth, requireDog, (req, res) => {
    const target = Number(req.params.userId);
    if (req.role !== 'owner') return res.status(403).json({ error: 'Only the pack owner can remove people.' });
    if (target === req.userId) return res.status(400).json({ error: 'Use “Leave pack” to remove yourself.' });
    const info = q.removeMember.run(req.dog.id, target);
    if (!info.changes) return res.status(404).json({ error: 'That person isn’t in this pack.' });
    res.json(mePayload(req.userId));
  });

  app.post('/api/pack/leave', requireAuth, requireDog, (req, res) => {
    tx(() => leavePack(req.userId));
    res.json(mePayload(req.userId));
  });

  // Public invite preview (the code itself is the secret). Rate limited against guessing.
  app.get('/api/invites/:code', inviteLimit, (req, res) => {
    const code = normalizeInviteCode(req.params.code);
    const inv = code && q.inviteByCode.get(code, Date.now());
    if (!inv) return res.status(404).json({ error: 'That invite link has expired or was reset. Ask for a new one.' });
    const dog = q.dogById.get(inv.dog_id);
    const inviter = inv.created_by ? q.userById.get(inv.created_by) : null;
    res.json({
      code,
      dogName: dog.name,
      breed: dog.breed,
      hasPhoto: !!dog.photo_type,
      photoVersion: dog.photo_version,
      invitedBy: inviter ? displayName(inviter) : null,
      memberCount: q.members.all(dog.id).length,
    });
  });

  app.get('/api/invites/:code/photo', inviteLimit, (req, res) => {
    const code = normalizeInviteCode(req.params.code);
    const inv = code && q.inviteByCode.get(code, Date.now());
    const dog = inv && q.dogById.get(inv.dog_id);
    if (!dog?.photo_type) return res.status(404).end();
    res.set('Content-Type', dog.photo_type);
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(dog.photo));
  });

  app.post('/api/invites/:code/accept', requireAuth, (req, res) => {
    const err = tx(() => acceptInvite(req.userId, req.params.code));
    if (err) return res.status(err.status).json({ error: err.error });
    res.json(mePayload(req.userId));
  });

  // --- events ---------------------------------------------------------------
  app.get('/api/events', requireAuth, requireDog, (req, res) => {
    const to = Number(req.query.to) || Date.now() + 1000 * 60 * 60 * 24;
    const from = Number(req.query.from) || to - 1000 * 60 * 60 * 24 * 90;
    res.json({ events: q.eventsRange.all(req.dog.id, from, to).map(publicEvent) });
  });

  app.post('/api/events', requireAuth, requireDog, json, (req, res) => {
    const { value, error } = validateEventInput(req.body || {});
    if (error) return res.status(400).json({ error });
    const hasPP = value.type === 'potty' || value.type === 'accident';
    if (hasPP && !value.pee && !value.poop) return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    const info = q.insertEvent.run(req.dog.id, value.type, value.occurred_at,
      hasPP ? value.pee || 0 : 0, hasPP ? value.poop || 0 : 0, value.note ?? null, req.userId, Date.now());
    res.status(201).json({ event: publicEvent(q.eventById.get(Number(info.lastInsertRowid), req.dog.id)) });
  });

  app.patch('/api/events/:id', requireAuth, requireDog, json, (req, res) => {
    const existing = q.eventById.get(Number(req.params.id), req.dog.id);
    if (!existing) return res.status(404).json({ error: 'Not found.' });
    const { value, error } = validateEventInput(req.body || {}, true);
    if (error) return res.status(400).json({ error });
    const merged = { ...existing, ...value };
    const hasPP = merged.type === 'potty' || merged.type === 'accident';
    if (hasPP && !merged.pee && !merged.poop) return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    if (!hasPP) { merged.pee = 0; merged.poop = 0; }
    q.updateEvent.run(merged.type, merged.occurred_at, merged.pee, merged.poop, merged.note, existing.id, req.dog.id);
    res.json({ event: publicEvent(q.eventById.get(existing.id, req.dog.id)) });
  });

  app.delete('/api/events/:id', requireAuth, requireDog, (req, res) => {
    const info = q.deleteEvent.run(Number(req.params.id), req.dog.id);
    if (!info.changes) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // JSON error handler (body too large, bad JSON, etc.)
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({
      error: status === 413 ? 'That file is too large.' : status < 500 ? 'Bad request.' : 'Something went wrong.',
    });
  });

  // --- static frontend --------------------------------------------------------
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
