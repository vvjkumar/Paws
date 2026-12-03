import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

test('invite to pack: shared dog, shared log, roles, leaving', async () => {
  const srv = await startServer();
  try {
    const a = srv.client(), b = srv.client(), c = srv.client(), anon = srv.client();
    const alex = (await a.call('POST', '/api/auth/register', { username: 'alex', password: 'password1' })).body.user;
    await a.call('PUT', '/api/dog', { name: 'Milo' });
    await a.call('PUT', '/api/dog/photo', new Uint8Array(300).fill(3), { 'content-type': 'image/png' });

    assert.equal((await a.call('GET', '/api/pack/invite')).body.invite, null);
    const inv = (await a.call('POST', '/api/pack/invite')).body.invite;
    assert.match(inv.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    // Public preview works with any formatting of the code, and exposes only the basics
    const preview = await anon.call('GET', `/api/invites/${inv.code.replace('-', '').toLowerCase()}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.dogName, 'Milo');
    assert.equal(preview.body.invitedBy, 'alex');
    assert.equal(preview.body.hasPhoto, true);
    assert.equal((await anon.call('GET', `/api/invites/${inv.code}/photo`)).body.byteLength, 300);
    assert.equal((await anon.call('GET', '/api/invites/ZZZZ-ZZZZ')).status, 404);
    assert.equal((await anon.call('POST', `/api/invites/${inv.code}/accept`)).status, 401);

    // Sign up straight into the pack
    const reg = await b.call('POST', '/api/auth/register', { username: 'blair', password: 'password2', invite: inv.code });
    assert.equal(reg.body.dog.name, 'Milo');
    assert.equal(reg.body.role, 'member');
    assert.deepEqual(reg.body.members.map((m) => [m.name, m.role]), [['alex', 'owner'], ['blair', 'member']]);
    assert.equal(reg.body.inviteError, null);

    // Both see and write the same log
    const e = await b.call('POST', '/api/events', { type: 'potty', occurredAt: Date.now() - 1000, pee: true });
    const seen = (await a.call('GET', '/api/events')).body.events;
    assert.equal(seen.length, 1);
    assert.equal(seen[0].createdBy, reg.body.user.id);
    assert.equal((await a.call('DELETE', `/api/events/${e.body.event.id}`)).status, 200);
    assert.equal((await b.call('GET', '/api/dog/photo')).body.byteLength, 300);

    // Existing user who already has a dog can't silently switch packs
    await c.call('POST', '/api/auth/register', { username: 'casey', password: 'password3' });
    await c.call('PUT', '/api/dog', { name: 'Luna' });
    const clash = await c.call('POST', `/api/invites/${inv.code}/accept`);
    assert.equal(clash.status, 409);
    assert.match(clash.body.error, /Luna/);
    // After leaving their own (solo) pack, Luna is deleted and they can join
    const left = await c.call('POST', '/api/pack/leave');
    assert.equal(left.body.dog, null);
    const joined = await c.call('POST', `/api/invites/${inv.code}/accept`);
    assert.equal(joined.body.members.length, 3);

    // Only the owner removes people; members can invite
    assert.equal((await b.call('DELETE', `/api/pack/members/${joined.body.user.id}`)).status, 403);
    assert.equal((await b.call('POST', '/api/pack/invite')).status, 201, 'members can create invite links');
    assert.equal((await anon.call('GET', `/api/invites/${inv.code}`)).status, 404, 'creating a new link resets the old one');
    const removed = await a.call('DELETE', `/api/pack/members/${joined.body.user.id}`);
    assert.equal(removed.body.members.length, 2);
    assert.equal((await c.call('GET', '/api/me')).body.dog, null);
    assert.equal((await c.call('GET', '/api/events')).status, 409);

    // Owner leaves → ownership passes to the next member; the dog survives
    await a.call('POST', '/api/pack/leave');
    const bm = (await b.call('GET', '/api/me')).body;
    assert.equal(bm.role, 'owner');
    assert.equal(bm.dog.name, 'Milo');

    // Revoking stops new joins
    const inv2 = (await b.call('POST', '/api/pack/invite')).body.invite;
    await b.call('DELETE', '/api/pack/invite');
    assert.equal((await a.call('POST', `/api/invites/${inv2.code}/accept`)).status, 404);

    // Deleting the last member's account deletes the dog and its log
    await b.call('DELETE', '/api/me');
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM dogs')).n, 0);
    assert.equal(alex.id > 0, true);
  } finally { await srv.close(); }
});
