import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { startServer } from './helpers.js';

const APP = { 'x-paws-client': 'app' };
const bearer = (token) => ({ ...APP, authorization: `Bearer ${token}` });
const sha256url = (v) => createHash('sha256').update(v).digest('base64url');

test('native app: bearer token auth, no cookie, CORS and CSRF rules', async () => {
  const srv = await startServer();
  try {
    const app = srv.client();
    const reg = await app.call('POST', '/api/auth/register', { username: 'phone_user', password: 'password123' }, APP);
    assert.equal(reg.status, 201);
    assert.equal(typeof reg.body.token, 'string');
    assert.equal(app.jar.size, 0, 'the native app never gets a cookie');

    // A different client holding only the token is signed in
    const other = srv.client();
    const me = await other.call('GET', '/api/me', null, bearer(reg.body.token));
    assert.equal(me.body.user.username, 'phone_user');
    assert.equal(other.jar.size, 0);
    assert.equal(me.body.user.notifications.hold, true);

    // Browsers never receive the token in the body (it stays httpOnly)
    const web = srv.client();
    const wr = await web.call('POST', '/api/auth/login', { username: 'phone_user', password: 'password123' });
    assert.equal(wr.body.token, undefined);
    assert.ok(web.jar.has('paws_session'));
    const login = await srv.client().call('POST', '/api/auth/login', { username: 'phone_user', password: 'password123' }, APP);
    assert.equal(typeof login.body.token, 'string');
    assert.notEqual(login.body.token, reg.body.token, 'each sign-in is its own session');

    // Bad tokens are just signed out
    assert.equal((await srv.client().call('GET', '/api/me', null, bearer('nope'))).body.user, null);
    // Bearer does not bypass the CSRF header
    const noHeader = await other.call('POST', '/api/auth/logout', null, { ...bearer(reg.body.token), 'x-paws': '0' });
    assert.equal(noHeader.status, 403);

    // Logging out kills that one token
    assert.equal((await other.call('POST', '/api/auth/logout', null, bearer(reg.body.token))).status, 200);
    assert.equal((await srv.client().call('GET', '/api/me', null, bearer(reg.body.token))).body.user, null);
    assert.equal((await srv.client().call('GET', '/api/me', null, bearer(login.body.token))).body.user.username, 'phone_user');

    // CORS: the app's origin is allowed, others are not
    const pre = await srv.client().call('OPTIONS', '/api/events', null, { origin: 'capacitor://localhost', 'access-control-request-method': 'POST' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'capacitor://localhost');
    assert.match(pre.headers['access-control-allow-headers'], /authorization/);
    assert.equal(pre.headers['access-control-allow-credentials'], undefined);
    const evil = await srv.client().call('GET', '/api/config', null, { origin: 'https://evil.example' });
    assert.equal(evil.headers['access-control-allow-origin'], undefined);
    const ok = await srv.client().call('GET', '/api/config', null, { origin: 'capacitor://localhost' });
    assert.equal(ok.headers['access-control-allow-origin'], 'capacitor://localhost');
  } finally { await srv.close(); }
});

// ---- Google sign-in handed to the app through a custom URL scheme -------------------------

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function fakeGoogle(identity) {
  const state = { nonce: null };
  const fetchImpl = async () => {
    const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: state.nonce, email_verified: true, ...identity };
    return new Response(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.sig` }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, state };
}

test('Google sign-in for the app: one-time code, redeemed only with the secret verifier', async () => {
  const g = fakeGoogle({ sub: 'g-app-1', email: 'app@example.com', given_name: 'Casey' });
  const srv = await startServer({ google: { clientId: CLIENT_ID, clientSecret: 's', publicUrl: null }, fetchImpl: g.fetchImpl, appScheme: 'pawsapp' });
  try {
    const verifier = randomBytes(48).toString('base64url');
    const challenge = sha256url(verifier);

    // Bad starts
    const c0 = srv.client();
    assert.equal((await c0.call('GET', '/api/auth/google/start?client=app&challenge=short')).status, 400);
    assert.equal((await c0.call('GET', `/api/auth/google/start?client=app&mode=link&challenge=${challenge}`)).status, 400);

    const run = async (c, { chal = challenge, query = '' } = {}) => {
      const start = await c.call('GET', `/api/auth/google/start?client=app&challenge=${chal}${query}`);
      assert.equal(start.status, 302);
      const url = new URL(start.location);
      g.state.nonce = url.searchParams.get('nonce');
      return c.call('GET', `/api/auth/google/callback?code=abc&state=${url.searchParams.get('state')}`);
    };

    const browser = srv.client();
    const cb = await run(browser);
    assert.equal(cb.status, 302);
    assert.match(cb.location, /^pawsapp:\/\/auth\?code=/);
    assert.equal(browser.jar.has('paws_session'), false, 'the browser sheet gets no session');
    const code = new URL(cb.location).searchParams.get('code');

    const native = srv.client();
    // Someone who intercepted the code but doesn't have the verifier gets nothing, and burns it
    const stolen = await native.call('POST', '/api/auth/exchange', { code, verifier: randomBytes(48).toString('base64url') }, APP);
    assert.equal(stolen.status, 401);
    assert.equal((await native.call('POST', '/api/auth/exchange', { code, verifier }, APP)).status, 401);

    const cb2 = await run(srv.client());
    const code2 = new URL(cb2.location).searchParams.get('code');
    const good = await native.call('POST', '/api/auth/exchange', { code: code2, verifier }, APP);
    assert.equal(good.status, 200);
    assert.equal(good.body.user.displayName, 'Casey');
    assert.equal(good.body.user.google, true);
    assert.equal(typeof good.body.token, 'string');
    assert.equal((await native.call('POST', '/api/auth/exchange', { code: code2, verifier }, APP)).status, 401, 'codes work once');
    assert.equal((await srv.client().call('GET', '/api/me', null, bearer(good.body.token))).body.user.displayName, 'Casey');

    // A user cancelling in Google goes back to the app, not the website
    const c3 = srv.client();
    const start = await c3.call('GET', `/api/auth/google/start?client=app&challenge=${challenge}`);
    const state = new URL(start.location).searchParams.get('state');
    const denied = await c3.call('GET', `/api/auth/google/callback?error=access_denied&state=${state}`);
    assert.match(denied.location, /^pawsapp:\/\/auth\?error=/);

    // Joining a pack through the same flow
    const owner = srv.client();
    await owner.call('POST', '/api/auth/register', { username: 'owner_a', password: 'password123' });
    await owner.call('PUT', '/api/dog', { name: 'Finn' });
    const inv = (await owner.call('POST', '/api/pack/invite')).body.invite.code;
    g.fetchImpl = undefined;
    const g2 = fakeGoogle({ sub: 'g-app-2', email: 'two@example.com', given_name: 'Dee' });
    Object.assign(g.state, g2.state);
    const joinCb = await run(srv.client(), { query: `&invite=${inv}` });
    const joinCode = new URL(joinCb.location).searchParams.get('code');
    const joined = await srv.client().call('POST', '/api/auth/exchange', { code: joinCode, verifier }, APP);
    assert.equal(joined.body.dog?.name, 'Finn');
    assert.equal(joined.body.role, 'member');
  } finally { await srv.close(); }
});

// ---- Sign in with Apple -------------------------------------------------------------------

function appleKit(audience = 'com.example.paws') {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const fetchImpl = async (url) => {
    assert.match(String(url), /appleid\.apple\.com\/auth\/keys/);
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const token = ({ sub = 'apple-sub-1', nonce, key = privateKey, claims = {}, kid = 'k1' } = {}) => {
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
    const body = Buffer.from(JSON.stringify({
      iss: 'https://appleid.apple.com', aud: audience, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000),
      sub, email: 'abc123@privaterelay.appleid.com', email_verified: 'true', is_private_email: 'true',
      nonce: createHash('sha256').update(nonce).digest('hex'), ...claims,
    })).toString('base64url');
    const sig = cryptoSign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
    return `${head}.${body}.${sig}`;
  };
  return { fetchImpl, token, wrongKey: other.privateKey };
}

test('Sign in with Apple: verified tokens only, name kept from first sign-in, invite, then add a password', async () => {
  const kit = appleKit();
  const srv = await startServer({ apple: { audiences: ['com.example.paws'] }, fetchImpl: kit.fetchImpl });
  try {
    assert.equal((await srv.client().call('GET', '/api/config')).body.apple, true);
    const nonce = randomBytes(16).toString('hex');
    const post = (body, c = srv.client()) => c.call('POST', '/api/auth/apple', body, APP);

    assert.equal((await post({ identityToken: kit.token({ nonce }) })).status, 400, 'nonce required');
    assert.equal((await post({ identityToken: kit.token({ nonce }), rawNonce: 'short' })).status, 400);
    assert.equal((await post({ identityToken: kit.token({ nonce }), rawNonce: randomBytes(16).toString('hex') })).status, 401, 'nonce mismatch');
    assert.equal((await post({ identityToken: kit.token({ nonce, key: kit.wrongKey }), rawNonce: nonce })).status, 401, 'bad signature');
    assert.equal((await post({ identityToken: kit.token({ nonce, claims: { aud: 'com.other.app' } }), rawNonce: nonce })).status, 401, 'wrong audience');
    assert.equal((await post({ identityToken: kit.token({ nonce, claims: { exp: Math.floor(Date.now() / 1000) - 3600 } }), rawNonce: nonce })).status, 401, 'expired');
    assert.equal((await post({ identityToken: kit.token({ nonce, claims: { iss: 'https://evil.example' } }), rawNonce: nonce })).status, 401, 'wrong issuer');
    assert.equal((await post({ identityToken: kit.token({ nonce, kid: 'unknown' }), rawNonce: nonce })).status, 401, 'unknown key');
    assert.equal((await post({ identityToken: 'garbage', rawNonce: nonce })).status, 401);

    const first = await post({ identityToken: kit.token({ nonce }), rawNonce: nonce, fullName: { givenName: 'Riley', familyName: 'Kim' } });
    assert.equal(first.status, 200);
    assert.equal(first.body.user.displayName, 'Riley Kim');
    assert.equal(first.body.user.apple, true);
    assert.equal(first.body.user.hasPassword, false);
    assert.equal(typeof first.body.token, 'string');

    // Apple only sends the name once: a later sign-in with no name keeps the account and its name
    const nonce2 = randomBytes(16).toString('hex');
    const again = await post({ identityToken: kit.token({ nonce: nonce2 }), rawNonce: nonce2 });
    assert.equal(again.body.user.id, first.body.user.id);
    assert.equal(again.body.user.displayName, 'Riley Kim');

    // Add a username and password so the same account works on the website
    const authed = srv.client();
    assert.equal((await authed.call('PUT', '/api/auth/password', { username: 'ri', password: 'password123' }, bearer(first.body.token))).status, 400);
    const set = await authed.call('PUT', '/api/auth/password', { username: 'riley_k', password: 'password123' }, bearer(first.body.token));
    assert.equal(set.status, 200);
    assert.equal(set.body.user.hasPassword, true);
    assert.equal((await authed.call('PUT', '/api/auth/password', { username: 'riley_k2', password: 'password123' }, bearer(first.body.token))).status, 409);
    const web = await srv.client().call('POST', '/api/auth/login', { username: 'riley_k', password: 'password123' });
    assert.equal(web.body.user.id, first.body.user.id);
    const taken = srv.client();
    await taken.call('POST', '/api/auth/register', { username: 'someone', password: 'password123' });
    const nonce3 = randomBytes(16).toString('hex');
    const second = await post({ identityToken: kit.token({ sub: 'apple-sub-2', nonce: nonce3 }), rawNonce: nonce3 });
    assert.equal((await taken.call('PUT', '/api/auth/password', { username: 'riley_k', password: 'password123' }, bearer(second.body.token))).status, 409, 'username taken');

    // Joining a pack in the same step
    const owner = srv.client();
    await owner.call('POST', '/api/auth/register', { username: 'dog_owner', password: 'password123' });
    await owner.call('PUT', '/api/dog', { name: 'Finn' });
    const inv = (await owner.call('POST', '/api/pack/invite')).body.invite.code;
    const nonce4 = randomBytes(16).toString('hex');
    const joined = await post({ identityToken: kit.token({ sub: 'apple-sub-3', nonce: nonce4 }), rawNonce: nonce4, invite: inv });
    assert.equal(joined.body.dog.name, 'Finn');
    assert.equal(joined.body.role, 'member');
  } finally { await srv.close(); }
});

test('Sign in with Apple is off unless configured', async () => {
  const srv = await startServer();
  try {
    const c = srv.client();
    assert.equal((await c.call('GET', '/api/config')).body.apple, false);
    assert.equal((await c.call('POST', '/api/auth/apple', { identityToken: 'x', rawNonce: 'y'.repeat(20) }, APP)).status, 404);
  } finally { await srv.close(); }
});

// ---- devices, notification settings, display name, widget, universal links ------------------

test('devices, notification preferences and display name', async () => {
  const srv = await startServer();
  try {
    const a = srv.client();
    const reg = await a.call('POST', '/api/auth/register', { username: 'dev_a', password: 'password123' }, APP);
    const tok = reg.body.token;
    const device = 'ab'.repeat(32);
    assert.equal((await a.call('PUT', '/api/devices', { token: 'nothex!' }, bearer(tok))).status, 400);
    assert.equal((await srv.client().call('PUT', '/api/devices', { token: device })).status, 401);
    assert.equal((await a.call('PUT', '/api/devices', { token: device.toUpperCase(), environment: 'sandbox', tz: 'America/Chicago', appVersion: '1.0' }, bearer(tok))).status, 200);
    let row = await srv.db.get('SELECT * FROM devices WHERE token = $1', [device]);
    assert.deepEqual([row.environment, row.tz, row.app_version], ['sandbox', 'America/Chicago', '1.0']);
    await a.call('PUT', '/api/devices', { token: device, tz: 'Not/AZone' }, bearer(tok));
    row = await srv.db.get('SELECT * FROM devices WHERE token = $1', [device]);
    assert.deepEqual([row.environment, row.tz], ['production', null], 'bad time zones are dropped, environment defaults to production');

    // The same phone signs into another account: the token moves, it is never duplicated
    const b = srv.client();
    const regB = await b.call('POST', '/api/auth/register', { username: 'dev_b', password: 'password123' }, APP);
    await b.call('PUT', '/api/devices', { token: device }, bearer(regB.body.token));
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM devices')).n, 1);
    assert.equal((await srv.db.get('SELECT user_id FROM devices')).user_id, regB.body.user.id);
    // ...and A cannot remove B's device
    await a.call('DELETE', `/api/devices/${device}`, null, bearer(tok));
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM devices')).n, 1);
    await b.call('DELETE', `/api/devices/${device}`, null, bearer(regB.body.token));
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM devices')).n, 0);

    // Preferences: partial updates, junk ignored
    const p = await a.call('PUT', '/api/me/notifications', { hold: false, quietStart: 23, quietEnd: 99, activity: 'yes' }, bearer(tok));
    assert.deepEqual(p.body.user.notifications, { hold: false, activity: true, quietStart: 23, quietEnd: 7 });

    // Display name
    assert.equal((await a.call('PATCH', '/api/me', { displayName: '  ' }, bearer(tok))).status, 400);
    assert.equal((await a.call('PATCH', '/api/me', { displayName: 'Alex M' }, bearer(tok))).body.user.displayName, 'Alex M');
  } finally { await srv.close(); }
});

test('widget summary: last potty, today counts in the caller\'s time zone, water state', async () => {
  const srv = await startServer();
  try {
    const c = srv.client();
    const reg = await c.call('POST', '/api/auth/register', { username: 'wid', password: 'password123' }, APP);
    const h = bearer(reg.body.token);
    assert.equal((await c.call('GET', '/api/widget', null, h)).status, 409, 'needs a dog first');
    await c.call('PUT', '/api/dog', { name: 'Finn', goalBreaks: 3, goalHoldMinutes: 360 }, h);
    let w = (await c.call('GET', '/api/widget', null, h)).body;
    assert.equal(w.lastPottyAt, null);
    assert.equal(w.goalReachedAt, null);
    assert.equal(w.water.away, false);

    const now = Date.now();
    const log = (type, ago, extra = {}) => c.call('POST', '/api/events', { type, occurredAt: now - ago * 60_000, ...extra }, h);
    await log('potty', 200, { pee: true });
    await log('potty', 30, { pee: true, poop: true });
    await log('accident', 90, { pee: true });
    await log('meal', 60);
    await log('water_away', 10);
    w = (await c.call('GET', '/api/widget?tz=UTC', null, h)).body;
    assert.equal(w.lastPottyAt, now - 30 * 60_000);
    assert.equal(w.goalReachedAt, now - 30 * 60_000 + 360 * 60_000);
    assert.equal(w.dog.name, 'Finn');
    assert.equal(w.water.away, true);
    assert.ok(w.water.since > 0);
    assert.ok(Math.abs(w.now - now) < 5_000);

    // "Today" follows the time zone the widget reports: a zone where it's already a new day sees fewer events
    const utcDay = new Date(now); utcDay.setUTCHours(0, 0, 0, 0);
    const minutesIntoUtcDay = Math.round((now - utcDay.getTime()) / 60_000);
    if (minutesIntoUtcDay > 210) {
      assert.equal(w.today.breaks, 2);
      assert.equal(w.today.accidents, 1);
      assert.equal(w.today.meals, 1);
    }
    // An invalid zone falls back to UTC instead of failing
    assert.equal((await c.call('GET', '/api/widget?tz=Mars/Base', null, h)).status, 200);
    assert.equal((await srv.client().call('GET', '/api/widget')).status, 401);
  } finally { await srv.close(); }
});

test('universal links file is served only when the app id is configured', async () => {
  const on = await startServer({ appleAppId: 'ABCDE12345.com.example.paws' });
  const off = await startServer();
  try {
    const r = await on.client().call('GET', '/.well-known/apple-app-site-association');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /application\/json/);
    assert.deepEqual(r.body.applinks.details[0].appIDs, ['ABCDE12345.com.example.paws']);
    assert.deepEqual(r.body.applinks.details[0].components, [{ '/': '/join/*' }]);
    assert.equal((await off.client().call('GET', '/.well-known/apple-app-site-association')).status, 404);
  } finally { await on.close(); await off.close(); }
});
