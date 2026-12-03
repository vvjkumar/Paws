import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function fakeGoogle(identity) {
  let lastBody = null;
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    lastBody = new URLSearchParams(init.body);
    const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, nonce: fakeGoogle.nonce, email_verified: true, ...identity };
    return new Response(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.sig` }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, get lastBody() { return lastBody; } };
}

async function googleRoundTrip(client, startPath) {
  const start = await client.call('GET', startPath);
  assert.equal(start.status, 302);
  const url = new URL(start.location);
  assert.equal(url.host, 'accounts.google.com');
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  fakeGoogle.nonce = url.searchParams.get('nonce');
  return client.call('GET', `/api/auth/google/callback?code=abc&state=${url.searchParams.get('state')}`);
}

test('Google sign-in: hidden when unconfigured', async () => {
  const srv = await startServer();
  try {
    const c = srv.client();
    assert.equal((await c.call('GET', '/api/config')).body.google, false);
    const r = await c.call('GET', '/api/auth/google/start');
    assert.match(r.location, /auth_error=/);
  } finally { await srv.close(); }
});

test('Google sign-in: sign up, sign in again, join via invite, link to password account', async () => {
  const g = fakeGoogle({ sub: 'g-123', email: 'sam@example.com', given_name: 'Sam' });
  const srv = await startServer({ google: { clientId: CLIENT_ID, clientSecret: 'shh', publicUrl: 'https://paws.example' }, fetchImpl: g.fetchImpl });
  try {
    assert.equal((await srv.client().call('GET', '/api/config')).body.google, true);

    // Owner creates a dog + invite with a password account
    const owner = srv.client();
    await owner.call('POST', '/api/auth/register', { username: 'owner', password: 'password1' });
    await owner.call('PUT', '/api/dog', { name: 'Milo' });
    const code = (await owner.call('POST', '/api/pack/invite')).body.invite.code;

    // New Google user arrives through the invite link
    const sam = srv.client();
    const cb = await googleRoundTrip(sam, `/api/auth/google/start?invite=${code}`);
    assert.equal(cb.status, 302);
    assert.equal(cb.location, '/');
    assert.equal(g.lastBody.get('redirect_uri'), 'https://paws.example/api/auth/google/callback');
    assert.ok(g.lastBody.get('code_verifier'));
    const me = (await sam.call('GET', '/api/me')).body;
    assert.equal(me.user.displayName, 'Sam');
    assert.equal(me.user.google, true);
    assert.equal(me.user.hasPassword, false);
    assert.equal(me.dog.name, 'Milo');
    assert.equal(me.role, 'member');

    // Same Google account again → same user, no duplicate
    const again = srv.client();
    await googleRoundTrip(again, '/api/auth/google/start');
    assert.equal((await again.call('GET', '/api/me')).body.user.id, me.user.id);
    assert.equal((await srv.db.get('SELECT COUNT(*)::int AS n FROM users')).n, 2);

    // Google-only users can't unlink (they'd be locked out)
    assert.equal((await sam.call('DELETE', '/api/auth/google')).status, 400);

    // Tampered state is rejected
    const bad = srv.client();
    await bad.call('GET', '/api/auth/google/start');
    const r = await bad.call('GET', '/api/auth/google/callback?code=abc&state=forged');
    assert.match(r.location, /auth_error=/);

    // Password user links a different Google account, then can sign in with it
    const g2 = fakeGoogle({ sub: 'g-owner', email: 'owner@example.com', name: 'Owner Person' });
    const srv2Opts = { google: { clientId: CLIENT_ID, clientSecret: 'shh', publicUrl: null }, fetchImpl: g2.fetchImpl, db: srv.db };
    const srv2 = await startServer(srv2Opts);
    try {
      const o = srv2.client();
      await o.call('POST', '/api/auth/login', { username: 'owner', password: 'password1' });
      const linked = await googleRoundTrip(o, '/api/auth/google/start?mode=link');
      assert.equal(linked.location, '/?notice=google_linked#profile');
      const om = (await o.call('GET', '/api/me')).body;
      assert.equal(om.user.google, true);
      assert.equal(om.user.hasPassword, true);
      const viaGoogle = srv2.client();
      await googleRoundTrip(viaGoogle, '/api/auth/google/start');
      assert.equal((await viaGoogle.call('GET', '/api/me')).body.user.id, om.user.id);
      assert.equal((await o.call('DELETE', '/api/auth/google')).body.user.google, false);
    } finally { await srv2.close(); }
  } finally { await srv.close(); }
});

test('Google sign-in starts on PUBLIC_URL when reached from another hostname', async () => {
  const { googleConfig } = await import('../google.js');
  const cfg = googleConfig({ GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'shh', PUBLIC_URL: 'https://paws.example/ ' });
  assert.equal(cfg.publicUrl, 'https://paws.example');
  const srv = await startServer({ google: cfg });
  try {
    const r = await srv.client().call('GET', '/api/auth/google/start?mode=login&invite=ABCD-EFGH');
    assert.equal(r.status, 302);
    assert.equal(r.location, 'https://paws.example/api/auth/google/start?mode=login&invite=ABCD-EFGH');
  } finally { await srv.close(); }
});
