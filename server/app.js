import express from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  SESSION_COOKIE, SESSION_TTL_MS, hashPassword, verifyPassword, newSessionToken,
  hashToken, validateCredentials, rateLimiter,
} from './auth.js';
import { EVENT_TYPES } from './db.js';

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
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

export function createApp(db, { secureCookies = false, staticDir = null } = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const q = {
    userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
    insertUser: db.prepare('INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)'),
    userById: db.prepare('SELECT id, username, created_at FROM users WHERE id = ?'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionByHash: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
    touchSession: db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
    dogByUser: db.prepare('SELECT * FROM dogs WHERE user_id = ?'),
    insertDog: db.prepare(`INSERT INTO dogs (user_id, name, breed, birthday, goal_breaks, goal_hold_minutes, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?)`),
    updateDog: db.prepare(`UPDATE dogs SET name = ?, breed = ?, birthday = ?, goal_breaks = ?, goal_hold_minutes = ?
                           WHERE user_id = ?`),
    setPhoto: db.prepare('UPDATE dogs SET photo = ?, photo_type = ?, photo_version = photo_version + 1 WHERE user_id = ?'),
    clearPhoto: db.prepare('UPDATE dogs SET photo = NULL, photo_type = NULL, photo_version = photo_version + 1 WHERE user_id = ?'),
    eventsRange: db.prepare('SELECT * FROM events WHERE dog_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at ASC'),
    eventById: db.prepare('SELECT * FROM events WHERE id = ? AND dog_id = ?'),
    insertEvent: db.prepare(`INSERT INTO events (dog_id, type, occurred_at, pee, poop, note, created_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`),
    deleteEvent: db.prepare('DELETE FROM events WHERE id = ? AND dog_id = ?'),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  };

  q.purgeSessions.run(Date.now());

  const setSessionCookie = (res, token) => {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: SESSION_TTL_MS, path: '/',
    });
  };

  const startSession = (res, userId) => {
    const token = newSessionToken();
    q.insertSession.run(hashToken(token), userId, Date.now() + SESSION_TTL_MS);
    setSessionCookie(res, token);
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
        // Sliding expiry: refresh roughly once a day.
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
    const dog = q.dogByUser.get(req.userId);
    if (!dog) return res.status(409).json({ error: 'Finish setting up your pup first.' });
    req.dog = dog;
    next();
  };

  const json = express.json({ limit: '64kb' });
  const authLimit = rateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });

  // --- auth -----------------------------------------------------------------
  app.post('/api/auth/register', authLimit, json, async (req, res) => {
    const { username, password } = req.body || {};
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
    res.status(201).json({ user: q.userById.get(id), dog: null });
  });

  app.post('/api/auth/login', authLimit, json, async (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const user = q.userByName.get(username.trim());
    // Always run a hash to keep timing similar for unknown users.
    const ok = user
      ? await verifyPassword(password, user.pass_hash)
      : (await hashPassword(password), false);
    if (!ok) return res.status(401).json({ error: 'Incorrect username or password.' });
    startSession(res, user.id);
    res.json({ user: q.userById.get(user.id), dog: publicDog(q.dogByUser.get(user.id)) });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (req.tokenHash) q.deleteSession.run(req.tokenHash);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    const user = req.userId ? q.userById.get(req.userId) : null;
    if (!user) return res.json({ user: null, dog: null });
    res.json({ user, dog: publicDog(q.dogByUser.get(req.userId)) });
  });

  app.delete('/api/me', requireAuth, (req, res) => {
    q.deleteUser.run(req.userId);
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
    const existing = q.dogByUser.get(req.userId);
    if (existing) q.updateDog.run(name, breed, birthday, goalBreaks, goalHold, req.userId);
    else q.insertDog.run(req.userId, name, breed, birthday, goalBreaks, goalHold, Date.now());
    res.json({ dog: publicDog(q.dogByUser.get(req.userId)) });
  });

  app.put('/api/dog/photo', requireAuth, requireDog,
    express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES }),
    (req, res) => {
      const type = (req.get('content-type') || '').split(';')[0].trim();
      if (!PHOTO_TYPES.has(type) || !Buffer.isBuffer(req.body) || req.body.length < 100) {
        return res.status(400).json({ error: 'Please upload a JPEG, PNG or WebP image.' });
      }
      q.setPhoto.run(req.body, type, req.userId);
      res.json({ dog: publicDog(q.dogByUser.get(req.userId)) });
    });

  app.delete('/api/dog/photo', requireAuth, requireDog, (req, res) => {
    q.clearPhoto.run(req.userId);
    res.json({ dog: publicDog(q.dogByUser.get(req.userId)) });
  });

  app.get('/api/dog/photo', requireAuth, requireDog, (req, res) => {
    if (!req.dog.photo_type) return res.status(404).end();
    res.set('Content-Type', req.dog.photo_type);
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.send(Buffer.from(req.dog.photo));
  });

  // --- events ---------------------------------------------------------------
  app.get('/api/events', requireAuth, requireDog, (req, res) => {
    const to = Number(req.query.to) || Date.now() + 1000 * 60 * 60 * 24;
    const from = Number(req.query.from) || to - 1000 * 60 * 60 * 24 * 90;
    const rows = q.eventsRange.all(req.dog.id, from, to);
    res.json({ events: rows.map(publicEvent) });
  });

  app.post('/api/events', requireAuth, requireDog, json, (req, res) => {
    const { value, error } = validateEventInput(req.body || {});
    if (error) return res.status(400).json({ error });
    if (value.type === 'potty' && !value.pee && !value.poop) {
      return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    }
    if (value.type === 'accident' && !value.pee && !value.poop) {
      return res.status(400).json({ error: 'Choose pee, poop, or both.' });
    }
    const hasPP = value.type === 'potty' || value.type === 'accident';
    const info = q.insertEvent.run(req.dog.id, value.type, value.occurred_at,
      hasPP ? value.pee || 0 : 0, hasPP ? value.poop || 0 : 0, value.note ?? null, Date.now());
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
    db.prepare('UPDATE events SET type = ?, occurred_at = ?, pee = ?, poop = ?, note = ? WHERE id = ? AND dog_id = ?')
      .run(merged.type, merged.occurred_at, merged.pee, merged.poop, merged.note, existing.id, req.dog.id);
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
