// Browser-only adapter used by the demo build: same surface as httpApi, but
// data lives in localStorage on this device. Never used by the real server build.
import { generateSampleEvents } from '../lib/sample.js';

const KEY = 'paws-demo-v2';
const INVITE_TTL = 7 * 24 * 60 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let memory = null;

function load() {
  if (memory) return memory;
  try { memory = JSON.parse(localStorage.getItem(KEY)) || null; } catch { memory = null; }
  if (!memory) memory = { users: {}, dogs: {}, invites: {}, session: null, nextId: 1 };
  return memory;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* private mode: keep in memory */ }
}
const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms));
const fail = (msg, status = 400) => { const e = new Error(msg); e.status = status; throw e; };
const nid = () => { const db = load(); return db.nextId++; };

async function hash(s) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('paws:' + s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let h = 5381; for (const c of s) h = (h * 33) ^ c.charCodeAt(0); return String(h >>> 0);
  }
}
const users = () => Object.values(load().users);
const userById = (id) => users().find((u) => u.id === id);
function current() {
  const u = userById(load().session);
  if (!u) fail('Please sign in.', 401);
  return u;
}
const dogOf = (u) => Object.values(load().dogs).find((d) => d.members.some((m) => m.userId === u.id)) || null;
function currentDog() {
  const d = dogOf(current());
  if (!d) fail('Set up your pup or join a pack first.', 409);
  return d;
}
function pubDog(d) {
  if (!d) return null;
  const { photo, events, members, nextEventId, ...rest } = d;
  return { ...rest, hasPhoto: !!photo };
}
function mePayload(u) {
  const d = dogOf(u);
  const role = d?.members.find((m) => m.userId === u.id)?.role || null;
  return {
    user: { id: u.id, username: u.username, displayName: u.displayName || u.username, email: null, hasPassword: true, google: false },
    dog: pubDog(d),
    role,
    members: d ? [...d.members]
      .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.joinedAt - b.joinedAt))
      .map((m) => { const x = userById(m.userId); return { id: x.id, name: x.displayName || x.username, username: x.username, role: m.role, joinedAt: m.joinedAt }; })
      : [],
  };
}
const normCode = (c) => { const s = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : null; };
function liveInvite(code) {
  const inv = code && load().invites[code];
  return inv && !inv.revoked && inv.expiresAt > Date.now() ? inv : null;
}
function leave(u) {
  const db = load();
  const d = dogOf(u);
  if (!d) return;
  const mine = d.members.find((m) => m.userId === u.id);
  d.members = d.members.filter((m) => m.userId !== u.id);
  if (!d.members.length) delete db.dogs[d.id];
  else if (mine.role === 'owner' && !d.members.some((m) => m.role === 'owner')) {
    d.members.sort((a, b) => a.joinedAt - b.joinedAt)[0].role = 'owner';
  }
}
function accept(u, raw) {
  const inv = liveInvite(normCode(raw));
  if (!inv) fail('That invite link has expired or was reset. Ask for a new one.', 404);
  const mine = dogOf(u);
  if (mine?.id === inv.dogId) return;
  if (mine) fail(`You’re already in ${mine.name}’s pack. Leave it from Profile first, then use the invite again.`, 409);
  load().dogs[inv.dogId].members.push({ userId: u.id, role: 'member', joinedAt: Date.now() });
}

function validate(username, password) {
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test((username || '').trim())) fail('Username must be 3–32 characters: letters, numbers, dot, dash or underscore.');
  if ((password || '').length < 8) fail('Password must be at least 8 characters.');
}
function cleanEvent(ev) {
  const pp = ev.type === 'potty' || ev.type === 'accident';
  if (pp && !ev.pee && !ev.poop) fail('Choose pee, poop, or both.');
  return { ...ev, pee: pp ? !!ev.pee : false, poop: pp ? !!ev.poop : false, note: (ev.note || '').slice(0, 500) };
}

export const demoApi = {
  async config() { return { google: false, demo: true }; },
  async me() {
    await wait(60);
    try { return mePayload(current()); } catch { return null; }
  },
  async register(username, password, invite) {
    await wait();
    validate(username, password);
    const db = load();
    const k = username.trim().toLowerCase();
    if (db.users[k]) fail('That username is taken.', 409);
    const u = { id: nid(), username: username.trim(), pass: await hash(password) };
    db.users[k] = u;
    db.session = u.id;
    let inviteError = null;
    if (invite) { try { accept(u, invite); } catch (e) { inviteError = e.message; } }
    save();
    return { ...mePayload(u), inviteError };
  },
  async login(username, password, invite) {
    await wait();
    const db = load();
    const u = db.users[(username || '').trim().toLowerCase()];
    if (!u || u.pass !== (await hash(password || ''))) fail('Incorrect username or password.', 401);
    db.session = u.id;
    let inviteError = null;
    if (invite) { try { accept(u, invite); } catch (e) { inviteError = e.message; } }
    save();
    return { ...mePayload(u), inviteError };
  },
  async logout() { load().session = null; save(); },
  async deleteAccount() {
    const db = load(); const u = current();
    leave(u);
    delete db.users[u.username.toLowerCase()];
    db.session = null; save();
  },
  googleSignIn() { fail('Google sign-in turns on when Paws runs on its own server with Google credentials. In this demo, use a username and password.'); },
  googleLink() { fail('Google sign-in is available on the hosted app.'); },
  async googleUnlink() { fail('Google sign-in is available on the hosted app.'); },

  async saveDog(d) {
    await wait();
    const u = current();
    if (!d.name?.trim()) fail('Your pup needs a name.');
    const fields = {
      name: d.name.trim().slice(0, 40), breed: d.breed?.trim() || null, birthday: d.birthday || null,
      goalBreaks: Math.min(12, Math.max(1, Math.round(d.goalBreaks || 3))),
      goalHoldMinutes: Math.min(960, Math.max(30, Math.round(d.goalHoldMinutes || 360))),
    };
    let dog = dogOf(u);
    if (dog) Object.assign(dog, fields);
    else {
      dog = { id: nid(), photo: null, photoVersion: 0, events: [], nextEventId: 1, members: [{ userId: u.id, role: 'owner', joinedAt: Date.now() }], ...fields };
      load().dogs[dog.id] = dog;
    }
    save();
    return pubDog(dog);
  },
  async uploadPhoto(blob) {
    const d = currentDog();
    d.photo = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
    });
    d.photoVersion++;
    save();
    return pubDog(d);
  },
  async removePhoto() { const d = currentDog(); d.photo = null; d.photoVersion++; save(); return pubDog(d); },
  photoUrl(dog) {
    if (!dog?.hasPhoto) return null;
    return load().dogs[dog.id]?.photo || null;
  },

  async getInvite() {
    const d = currentDog();
    const hit = Object.entries(load().invites).find(([c, i]) => i.dogId === d.id && liveInvite(c));
    return hit ? { code: hit[0], expiresAt: hit[1].expiresAt } : null;
  },
  async createInvite() {
    await wait();
    const d = currentDog(); const db = load();
    for (const i of Object.values(db.invites)) if (i.dogId === d.id) i.revoked = true;
    let s = ''; for (let i = 0; i < 8; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    const code = `${s.slice(0, 4)}-${s.slice(4)}`;
    db.invites[code] = { dogId: d.id, createdBy: current().id, expiresAt: Date.now() + INVITE_TTL };
    save();
    return { code, expiresAt: db.invites[code].expiresAt };
  },
  async revokeInvite() {
    const d = currentDog();
    for (const i of Object.values(load().invites)) if (i.dogId === d.id) i.revoked = true;
    save();
  },
  async removeMember(userId) {
    const u = current(); const d = currentDog();
    if (d.members.find((m) => m.userId === u.id)?.role !== 'owner') fail('Only the pack owner can remove people.', 403);
    d.members = d.members.filter((m) => m.userId !== userId);
    save();
    return mePayload(u);
  },
  async leavePack() { const u = current(); leave(u); save(); return mePayload(u); },
  async previewInvite(raw) {
    await wait(80);
    const code = normCode(raw);
    const inv = liveInvite(code);
    if (!inv) fail('That invite link has expired or was reset. Ask for a new one.', 404);
    const d = load().dogs[inv.dogId];
    const by = userById(inv.createdBy);
    return { code, dogName: d.name, breed: d.breed, hasPhoto: !!d.photo, photoVersion: d.photoVersion, invitedBy: by ? by.displayName || by.username : null, memberCount: d.members.length, _dogId: d.id };
  },
  invitePhotoUrl(preview) { return preview?._dogId ? load().dogs[preview._dogId]?.photo || null : null; },
  async acceptInvite(code) { await wait(); const u = current(); accept(u, code); save(); return mePayload(u); },
  inviteLink(code) { return `${location.href.split('#')[0]}#join-${code}`; },

  async listEvents(from, to) {
    await wait(60);
    return currentDog().events.filter((e) => e.occurredAt >= from && e.occurredAt < to).sort((a, b) => a.occurredAt - b.occurredAt);
  },
  async createEvent(ev) {
    await wait(90);
    const d = currentDog();
    const e = { id: d.nextEventId++, ...cleanEvent(ev), createdBy: current().id };
    d.events.push(e);
    save();
    return e;
  },
  async updateEvent(id, patch) {
    await wait(90);
    const d = currentDog();
    const i = d.events.findIndex((e) => e.id === id);
    if (i < 0) fail('Not found.', 404);
    d.events[i] = { ...cleanEvent({ ...d.events[i], ...patch }), id };
    save();
    return d.events[i];
  },
  async deleteEvent(id) {
    const d = currentDog();
    d.events = d.events.filter((e) => e.id !== id);
    save();
  },

  // Demo-only helpers
  async loadSample() {
    const d = currentDog();
    const ids = d.members.map((m) => m.userId);
    d.events = generateSampleEvents().map((e, i) => ({ id: d.nextEventId++, ...e, createdBy: ids[(i * 7) % 10 < 3 && ids.length > 1 ? 1 : 0] }));
    save();
  },
  async startSampleAccount() {
    const db = load();
    for (const k of ['demo', 'jordan']) {
      const old = db.users[k];
      if (old) { const d = dogOf(old); if (d) delete db.dogs[d.id]; delete db.users[k]; }
    }
    const me = { id: nid(), username: 'demo', displayName: 'You', pass: await hash('demo-pass') };
    const jordan = { id: nid(), username: 'jordan', displayName: 'Jordan', pass: await hash('jordan-pass') };
    db.users.demo = me; db.users.jordan = jordan;
    const dog = {
      id: nid(), name: 'Biscuit', breed: 'Mini Goldendoodle', birthday: null, goalBreaks: 3, goalHoldMinutes: 360,
      photo: null, photoVersion: 0, events: [], nextEventId: 1,
      members: [{ userId: me.id, role: 'owner', joinedAt: Date.now() - 864e5 * 21 }, { userId: jordan.id, role: 'member', joinedAt: Date.now() - 864e5 * 20 }],
    };
    db.dogs[dog.id] = dog;
    db.session = me.id;
    save();
    await demoApi.loadSample();
    return mePayload(me);
  },
};
