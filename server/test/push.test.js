import { test } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import { generateKeyPairSync, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { startServer } from './helpers.js';
import { createApnsClient, apnsConfig, isDeadToken } from '../apns.js';
import { startOfDayInTz, inQuietHours, isValidTz } from '../tz.js';

const APP = { 'x-paws-client': 'app' };
const bearer = (t) => ({ ...APP, authorization: `Bearer ${t}` });

// ---- APNs client against local HTTP/2 servers standing in for Apple --------------------------

const p8 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });

async function fakeApple(handler) {
  const seen = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.on('data', (c) => { body += c; });
    stream.on('end', () => {
      seen.push({ headers, body: JSON.parse(body || '{}') });
      const [status, reason] = handler(headers[':path'].split('/').pop(), headers);
      stream.respond({ ':status': status });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

test('apnsConfig reads the key as PEM, escaped PEM or base64, and needs all four values', () => {
  const env = { APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', APNS_BUNDLE_ID: 'com.example.paws' };
  assert.equal(apnsConfig({ ...env }), null);
  assert.equal(apnsConfig({ ...env, APNS_KEY: p8 }).key, p8);
  assert.equal(apnsConfig({ ...env, APNS_KEY: p8.replace(/\n/g, '\\n') }).key, p8);
  assert.equal(apnsConfig({ ...env, APNS_KEY: Buffer.from(p8).toString('base64') }).key, p8);
});

test('APNs client: signed ES256 provider token, headers, dead tokens, sandbox/production fallback', async () => {
  const production = await fakeApple((tok) => (tok === 'gone' ? [410, 'Unregistered'] : tok === 'sandboxonly' ? [400, 'BadDeviceToken'] : tok === 'junk' ? [400, 'BadDeviceToken'] : [200]));
  const sandbox = await fakeApple((tok) => (tok === 'sandboxonly' ? [200] : [400, 'BadDeviceToken']));
  try {
    const origins = { 'https://api.push.apple.com': production.url, 'https://api.sandbox.push.apple.com': sandbox.url };
    const client = createApnsClient({ keyId: 'KEY1234567', teamId: 'TEAM123456', key: p8, bundleId: 'com.example.paws' },
      { connect: (origin) => http2.connect(origins[origin]) });
    const payload = { aps: { alert: { title: 't', body: 'b' } } };
    const out = await client.sendAll([
      { token: 'good', environment: 'production', payload, expiresAt: Date.now() + 60_000, collapseId: 'c1' },
      { token: 'gone', environment: 'production', payload },
      { token: 'sandboxonly', environment: 'production', payload },
      { token: 'junk', environment: 'production', payload },
    ]);
    assert.deepEqual(out.map((r) => [r.ok, r.status, r.reason, r.environment]), [
      [true, 200, null, 'production'],
      [false, 410, 'Unregistered', 'production'],
      [true, 200, null, 'sandbox'],
      [false, 400, 'BadDeviceToken', 'production'],
    ]);
    assert.equal(isDeadToken(out[1]), true);
    assert.equal(isDeadToken(out[0]), false);

    const good = production.seen.find((s) => s.headers[':path'] === '/3/device/good');
    assert.equal(good.headers['apns-topic'], 'com.example.paws');
    assert.equal(good.headers['apns-push-type'], 'alert');
    assert.equal(good.headers['apns-priority'], '10');
    assert.equal(good.headers['apns-collapse-id'], 'c1');
    assert.ok(Number(good.headers['apns-expiration']) > Date.now() / 1000);
    assert.deepEqual(good.body, payload);

    // The Authorization token is a real ES256 JWT signed by the .p8 key
    const [h, b, s] = good.headers.authorization.replace(/^bearer /, '').split('.');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'KEY1234567' });
    assert.equal(JSON.parse(Buffer.from(b, 'base64url')).iss, 'TEAM123456');
    const pub = createPublicKey(p8);
    assert.equal(cryptoVerify('sha256', Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), true);

    // An unreachable APNs host is a per-message failure, not a crash
    const dead = createApnsClient({ keyId: 'k', teamId: 't', key: p8, bundleId: 'x' }, { connect: () => http2.connect('http://127.0.0.1:1') });
    const r = await dead.sendAll([{ token: 'a', environment: 'production', payload }]);
    assert.equal(r[0].ok, false);
  } finally { production.close(); sandbox.close(); }
});

// ---- time zone helpers -----------------------------------------------------------------------

test('time zone helpers: validation, local day start, quiet hours that wrap midnight', () => {
  assert.equal(isValidTz('America/Chicago'), true);
  assert.equal(isValidTz('Nope/Zone'), false);
  assert.equal(isValidTz(null), false);
  // 2026-01-15 03:30 UTC is still Jan 14 in Chicago (UTC-6): day starts 2026-01-14 06:00 UTC
  assert.equal(startOfDayInTz(Date.UTC(2026, 0, 15, 3, 30), 'America/Chicago'), Date.UTC(2026, 0, 14, 6, 0));
  assert.equal(startOfDayInTz(Date.UTC(2026, 0, 15, 3, 30), 'UTC'), Date.UTC(2026, 0, 15, 0, 0));
  const at = (h) => Date.UTC(2026, 0, 15, h, 0);
  assert.equal(inQuietHours(at(23), 'UTC', 22, 7), true);
  assert.equal(inQuietHours(at(3), 'UTC', 22, 7), true);
  assert.equal(inQuietHours(at(7), 'UTC', 22, 7), false, 'end hour is outside the window');
  assert.equal(inQuietHours(at(12), 'UTC', 22, 7), false);
  assert.equal(inQuietHours(at(23), 'UTC', 9, 9), false, 'start === end means no quiet hours');
  assert.equal(inQuietHours(at(4), 'America/Chicago', 22, 7), true, '04:00 UTC is 22:00 in Chicago');
  assert.equal(inQuietHours(at(13), 'UTC', 9, 17), true, 'non-wrapping window');
});

// ---- activity pushes, reminders and the cron endpoint ----------------------------------------

function fakeApns(respond = () => ({ ok: true, status: 200, reason: null })) {
  const batches = [];
  return {
    batches,
    sent: () => batches.flat(),
    sendAll: async (msgs) => { batches.push(msgs); return msgs.map((m) => ({ ...respond(m), environment: m.environment })); },
  };
}

async function pack(srv, { tz = 'UTC' } = {}) {
  const owner = srv.client();
  const o = await owner.call('POST', '/api/auth/register', { username: 'owner_x', password: 'password123' }, APP);
  const oh = bearer(o.body.token);
  await owner.call('PATCH', '/api/me', { displayName: 'Olive' }, oh);
  await owner.call('PUT', '/api/dog', { name: 'Finn', goalBreaks: 3, goalHoldMinutes: 120 }, oh);
  const inv = (await owner.call('POST', '/api/pack/invite', null, oh)).body.invite.code;
  const member = srv.client();
  const m = await member.call('POST', '/api/auth/register', { username: 'member_x', password: 'password123', invite: inv }, APP);
  const mh = bearer(m.body.token);
  const devOwner = 'aa'.repeat(32); const devMember = 'bb'.repeat(32);
  await owner.call('PUT', '/api/devices', { token: devOwner, tz }, oh);
  await member.call('PUT', '/api/devices', { token: devMember, tz }, mh);
  return { owner, oh, member, mh, devOwner, devMember, ownerId: o.body.user.id, memberId: m.body.user.id };
}

test('activity push: goes to the rest of the pack only, honors preferences and quiet hours, prunes dead tokens', async () => {
  const apns = fakeApns();
  const srv = await startServer({ apns });
  try {
    const p = await pack(srv);
    // Quiet hours are evaluated at the real current time; make the test independent of it
    await p.member.call('PUT', '/api/me/notifications', { quietStart: 0, quietEnd: 0 }, p.mh);
    await p.owner.call('PUT', '/api/me/notifications', { quietStart: 0, quietEnd: 0 }, p.oh);

    await p.owner.call('POST', '/api/events', { type: 'meal', occurredAt: Date.now() }, p.oh);
    await srv.drain();
    let sent = apns.sent();
    assert.equal(sent.length, 1, 'the person who logged it is not notified');
    assert.equal(sent[0].token, p.devMember);
    assert.equal(sent[0].payload.aps.alert.title, 'Finn ate');
    assert.equal(sent[0].payload.aps.alert.body, 'Olive logged a meal.');
    assert.equal(sent[0].payload.kind, 'activity');

    // Opting out of activity pushes silences them
    await p.member.call('PUT', '/api/me/notifications', { activity: false }, p.mh);
    apns.batches.length = 0;
    await p.owner.call('POST', '/api/events', { type: 'potty', pee: true, occurredAt: Date.now() }, p.oh);
    await srv.drain();
    assert.equal(apns.sent().length, 0);

    // Quiet hours that cover every hour silence them too
    await p.member.call('PUT', '/api/me/notifications', { activity: true, quietStart: 0, quietEnd: 23 }, p.mh);
    const hourNow = new Date().getUTCHours();
    await p.member.call('PUT', '/api/me/notifications', { quietStart: hourNow, quietEnd: (hourNow + 1) % 24 }, p.mh);
    await p.owner.call('POST', '/api/events', { type: 'meal', occurredAt: Date.now() }, p.oh);
    await srv.drain();
    assert.equal(apns.sent().length, 0, 'inside quiet hours');
  } finally { await srv.close(); }
});

test('activity push: a token Apple rejects as unregistered is deleted', async () => {
  const apns = fakeApns((m) => (m.token.startsWith('bb') ? { ok: false, status: 410, reason: 'Unregistered' } : { ok: true, status: 200, reason: null }));
  const srv = await startServer({ apns });
  try {
    const p = await pack(srv);
    for (const [c, h] of [[p.owner, p.oh], [p.member, p.mh]]) await c.call('PUT', '/api/me/notifications', { quietStart: 0, quietEnd: 0 }, h);
    await p.owner.call('POST', '/api/events', { type: 'meal', occurredAt: Date.now() }, p.oh);
    await srv.drain();
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM devices WHERE token = $1', [p.devMember])).n, 0);
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM devices WHERE token = $1', [p.devOwner])).n, 1);
  } finally { await srv.close(); }
});

test('hold reminders: queued from the last potty, rescheduled on edits, sent once, superseded by newer breaks', async () => {
  const apns = fakeApns();
  const srv = await startServer({ apns, cronSecret: 'secret-123' });
  try {
    const p = await pack(srv);
    for (const [c, h] of [[p.owner, p.oh], [p.member, p.mh]]) await c.call('PUT', '/api/me/notifications', { quietStart: 0, quietEnd: 0 }, h);
    const cron = (secret) => srv.client().call('GET', '/api/cron/reminders', null, secret ? { authorization: `Bearer ${secret}` } : {});
    const MIN = 60_000;
    const now = Date.now();
    const holds = () => apns.sent().filter((m) => m.payload.kind === 'hold');

    assert.equal((await cron()).status, 401);
    assert.equal((await cron('wrong')).status, 401);
    assert.deepEqual(await cron('secret-123').then((r) => r.body), { configured: true, due: 0, sent: 0, skipped: 0 });

    // No potty yet means no reminder. A potty 110 min ago with a 120 min goal is due 5 minutes ago (15 min lead).
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM dog_reminders')).n, 0);
    const ev = (await p.owner.call('POST', '/api/events', { type: 'potty', pee: true, occurredAt: now - 110 * MIN }, p.oh)).body;
    await srv.drain();
    const row = await srv.db.get('SELECT * FROM dog_reminders');
    assert.equal(row.anchor_at, now - 110 * MIN);
    assert.equal(row.due_at, now - 110 * MIN + 120 * MIN - 15 * MIN);
    assert.equal(row.sent_at, null);

    await srv.drain(); apns.batches.length = 0;
    const first = (await cron('secret-123')).body;
    assert.deepEqual([first.due, first.sent, first.skipped], [1, 2, 0], 'both pack members get it');
    const titles = new Set(holds().map((m) => m.payload.aps.alert.title));
    assert.deepEqual([...titles], ['Finn’s break is coming up']);
    assert.match(holds()[0].payload.aps.alert.body, /1h 50m since the last potty break\. Goal hold: 2h\./);
    assert.equal(holds()[0].payload.kind, 'hold');

    // Calling again (or two schedulers at once) never double-sends
    await srv.drain(); apns.batches.length = 0;
    const [a, b] = await Promise.all([cron('secret-123'), cron('secret-123')]);
    assert.equal(a.body.due + b.body.due, 0);
    assert.equal(holds().length, 0);

    // Editing only the note (same time) keeps the sent flag; moving the time re-arms it
    await p.owner.call('PATCH', `/api/events/${ev.event?.id ?? ev.id}`, { note: 'good dog' }, p.oh);
    assert.notEqual((await srv.db.get('SELECT sent_at FROM dog_reminders')).sent_at, null);
    await p.owner.call('PATCH', `/api/events/${ev.event?.id ?? ev.id}`, { occurredAt: now - 100 * MIN }, p.oh);
    assert.equal((await srv.db.get('SELECT sent_at FROM dog_reminders')).sent_at, null);

    // Deleting the only potty clears the reminder
    await p.owner.call('DELETE', `/api/events/${ev.event?.id ?? ev.id}`, null, p.oh);
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM dog_reminders')).n, 0);

    // A reminder that is already hours overdue is dropped instead of sent late
    await p.owner.call('POST', '/api/events', { type: 'potty', pee: true, occurredAt: now - 6 * 60 * MIN }, p.oh);
    await srv.drain(); apns.batches.length = 0;
    const stale = (await cron('secret-123')).body;
    assert.deepEqual([stale.due, stale.sent, stale.skipped], [1, 0, 1]);
    assert.equal(holds().length, 0);

    // A newer break logged after the claim but before delivery supersedes the reminder
    await srv.db.run('DELETE FROM events');
    await p.owner.call('POST', '/api/events', { type: 'potty', pee: true, occurredAt: now - 110 * MIN }, p.oh);
    await srv.db.run(`INSERT INTO events (dog_id, type, occurred_at, pee, poop, created_at) SELECT dog_id, 'potty', $1, 1, 0, $1 FROM dog_members LIMIT 1`, [now - 5 * MIN]);
    await srv.drain(); apns.batches.length = 0;
    const sup = (await cron('secret-123')).body;
    assert.deepEqual([sup.sent, sup.skipped], [0, 1]);
  } finally { await srv.close(); }
});

test('cron endpoint is off without a secret, and reminders report unconfigured without APNs', async () => {
  const noSecret = await startServer();
  const noApns = await startServer({ cronSecret: 'abc' });
  try {
    assert.equal((await noSecret.client().call('GET', '/api/cron/reminders')).status, 503);
    const r = await noApns.client().call('GET', '/api/cron/reminders', null, { authorization: 'Bearer abc' });
    assert.equal(r.body.configured, false);
  } finally { await noSecret.close(); await noApns.close(); }
});
