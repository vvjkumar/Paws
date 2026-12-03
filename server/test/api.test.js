import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

test('register, onboard, log events, data round trip and isolation', async () => {
  const srv = await startServer();
  try {
    let { call } = srv.client();
    assert.equal((await call('GET', '/api/me')).body.user, null);
    assert.equal((await call('POST', '/api/auth/register', { username: 'ab', password: 'short' })).status, 400);

    const reg = await call('POST', '/api/auth/register', { username: 'milo_family', password: 'goodboy123' });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.dog, null);
    assert.equal(reg.body.user.displayName, 'milo_family');
    assert.equal(reg.body.user.hasPassword, true);
    assert.equal((await call('POST', '/api/auth/register', { username: 'MILO_family', password: 'goodboy123' })).status, 409);

    assert.equal((await call('GET', '/api/events')).status, 409);

    const dog = await call('PUT', '/api/dog', { name: 'Milo', breed: 'Golden Retriever', goalBreaks: 3, goalHoldMinutes: 360 });
    assert.equal(dog.status, 200);
    assert.equal(dog.body.dog.name, 'Milo');
    const me = await call('GET', '/api/me');
    assert.equal(me.body.role, 'owner');
    assert.equal(me.body.members.length, 1);

    const img = new Uint8Array(200).fill(7);
    const photo = await call('PUT', '/api/dog/photo', img, { 'content-type': 'image/jpeg' });
    assert.equal(photo.body.dog.hasPhoto, true);
    assert.equal((await call('GET', '/api/dog/photo')).body.byteLength, 200);

    const now = Date.now();
    assert.equal((await call('POST', '/api/events', { type: 'potty', occurredAt: now, pee: false, poop: false })).status, 400);
    const both = await call('POST', '/api/events', { type: 'potty', occurredAt: now - 3600e3, pee: true, poop: true, note: 'park' });
    assert.equal(both.status, 201);
    assert.deepEqual([both.body.event.pee, both.body.event.poop], [true, true]);
    assert.equal(both.body.event.createdBy, reg.body.user.id);
    const meal = await call('POST', '/api/events', { type: 'meal', occurredAt: now - 7200e3, pee: true });
    assert.equal(meal.body.event.pee, false, 'meals never carry pee/poop');
    await call('POST', '/api/events', { type: 'water_away', occurredAt: now });
    await call('POST', '/api/events', { type: 'accident', occurredAt: now - 60e3, pee: true });

    const list = await call('GET', '/api/events');
    assert.deepEqual(list.body.events.map((e) => e.type), ['meal', 'potty', 'accident', 'water_away']);

    const upd = await call('PATCH', `/api/events/${both.body.event.id}`, { poop: false });
    assert.equal(upd.body.event.poop, false);
    assert.equal((await call('PATCH', `/api/events/${both.body.event.id}`, { pee: false })).status, 400);
    assert.equal((await call('DELETE', `/api/events/${meal.body.event.id}`)).status, 200);
    assert.equal((await call('GET', '/api/events')).body.events.length, 3);

    // CSRF guard
    assert.equal((await call('POST', '/api/events', { type: 'meal', occurredAt: now }, { 'x-paws': '0' })).status, 403);

    // Another user cannot see Milo's data
    ({ call } = srv.client());
    await call('POST', '/api/auth/register', { username: 'someone_else', password: 'password99' });
    await call('PUT', '/api/dog', { name: 'Luna' });
    assert.equal((await call('GET', '/api/events')).body.events.length, 0);
    assert.equal((await call('DELETE', `/api/events/${both.body.event.id}`)).status, 404);

    // Login flow
    ({ call } = srv.client());
    assert.equal((await call('POST', '/api/auth/login', { username: 'milo_family', password: 'wrongpass' })).status, 401);
    const login = await call('POST', '/api/auth/login', { username: 'Milo_Family', password: 'goodboy123' });
    assert.equal(login.status, 200);
    assert.equal(login.body.dog.name, 'Milo');
  } finally { await srv.close(); }
});
