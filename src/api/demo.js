// Browser-only adapter used by the demo build: same surface as httpApi, but
// data lives in localStorage on this device. Never used by the real server build.
import { generateSampleEvents } from '../lib/sample.js';

const KEY = 'paws-demo-v1';
let memory = null;

function load() {
  if (memory) return memory;
  try { memory = JSON.parse(localStorage.getItem(KEY)) || null; } catch { memory = null; }
  if (!memory) memory = { users: {}, session: null };
  return memory;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* private mode: keep in memory */ }
}
const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms));
const fail = (msg, status = 400) => { const e = new Error(msg); e.status = status; throw e; };

async function hash(s) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('paws:' + s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let h = 5381; for (const c of s) h = (h * 33) ^ c.charCodeAt(0); return String(h >>> 0);
  }
}
function current() {
  const db = load();
  const u = db.session && db.users[db.session.toLowerCase()];
  if (!u) fail('Please sign in.', 401);
  return u;
}
function pubDog(u) {
  if (!u.dog) return null;
  const { photo, ...rest } = u.dog;
  return { ...rest, hasPhoto: !!photo };
}
const userOut = (u) => ({ user: { id: u.id, username: u.username }, dog: pubDog(u) });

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
  async me() {
    await wait(60);
    try { return userOut(current()); } catch { return null; }
  },
  async register(username, password) {
    await wait();
    validate(username, password);
    const db = load();
    const k = username.trim().toLowerCase();
    if (db.users[k]) fail('That username is taken.', 409);
    db.users[k] = { id: Date.now(), username: username.trim(), pass: await hash(password), dog: null, events: [], nextId: 1 };
    db.session = k;
    save();
    return userOut(db.users[k]);
  },
  async login(username, password) {
    await wait();
    const db = load();
    const u = db.users[(username || '').trim().toLowerCase()];
    if (!u || u.pass !== (await hash(password || ''))) fail('Incorrect username or password.', 401);
    db.session = u.username.toLowerCase();
    save();
    return userOut(u);
  },
  async logout() { const db = load(); db.session = null; save(); },
  async deleteAccount() { const db = load(); delete db.users[db.session]; db.session = null; save(); },
  async saveDog(d) {
    await wait();
    const u = current();
    if (!d.name?.trim()) fail('Your pup needs a name.');
    u.dog = {
      ...(u.dog || { id: 1, photo: null, photoVersion: 0 }),
      name: d.name.trim().slice(0, 40), breed: d.breed?.trim() || null, birthday: d.birthday || null,
      goalBreaks: Math.min(12, Math.max(1, Math.round(d.goalBreaks || 3))),
      goalHoldMinutes: Math.min(960, Math.max(30, Math.round(d.goalHoldMinutes || 360))),
    };
    save();
    return pubDog(u);
  },
  async uploadPhoto(blob) {
    const u = current();
    u.dog.photo = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob);
    });
    u.dog.photoVersion = (u.dog.photoVersion || 0) + 1;
    save();
    return pubDog(u);
  },
  async removePhoto() { const u = current(); u.dog.photo = null; u.dog.photoVersion++; save(); return pubDog(u); },
  photoUrl(dog) {
    if (!dog?.hasPhoto) return null;
    try { return current().dog.photo; } catch { return null; }
  },
  async listEvents(from, to) {
    await wait(80);
    return current().events.filter((e) => e.occurredAt >= from && e.occurredAt < to).sort((a, b) => a.occurredAt - b.occurredAt);
  },
  async createEvent(ev) {
    await wait(90);
    const u = current();
    const e = { id: u.nextId++, ...cleanEvent(ev) };
    u.events.push(e);
    save();
    return e;
  },
  async updateEvent(id, patch) {
    await wait(90);
    const u = current();
    const i = u.events.findIndex((e) => e.id === id);
    if (i < 0) fail('Not found.', 404);
    u.events[i] = { ...cleanEvent({ ...u.events[i], ...patch }), id };
    save();
    return u.events[i];
  },
  async deleteEvent(id) {
    const u = current();
    u.events = u.events.filter((e) => e.id !== id);
    save();
  },
  // Demo-only helpers
  async loadSample() {
    const u = current();
    const sample = generateSampleEvents();
    u.events = sample.map((e) => ({ id: u.nextId++, ...e }));
    save();
  },
  async startSampleAccount() {
    const db = load();
    const k = 'demo';
    db.users[k] = {
      id: 1, username: 'demo', pass: await hash('demo-pass'), nextId: 1, events: [],
      dog: { id: 1, name: 'Biscuit', breed: 'Mini Goldendoodle', birthday: null, goalBreaks: 3, goalHoldMinutes: 360, photo: null, photoVersion: 0 },
    };
    db.session = k;
    save();
    await demoApi.loadSample();
    return userOut(db.users[k]);
  },
};
