// Apple Push Notification service over HTTP/2 with token-based (.p8 key) auth.
import http2 from 'node:http2';
import { createPrivateKey, sign } from 'node:crypto';

const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
const b64url = (v) => Buffer.from(v).toString('base64url');

/** APNS_KEY may be the .p8 text (with real or escaped newlines) or that text base64 encoded. */
export function apnsConfig(env = process.env) {
  const { APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY, APNS_BUNDLE_ID } = env;
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_KEY || !APNS_BUNDLE_ID) return null;
  const key = APNS_KEY.includes('BEGIN') ? APNS_KEY.replace(/\\n/g, '\n') : Buffer.from(APNS_KEY, 'base64').toString('utf8');
  return { keyId: APNS_KEY_ID.trim(), teamId: APNS_TEAM_ID.trim(), key, bundleId: APNS_BUNDLE_ID.trim() };
}

/** True when Apple says this device token will never work again, so we should forget it. */
export const isDeadToken = (r) => !r.ok && (r.status === 410 || ['Unregistered', 'DeviceTokenNotForTopic', 'BadDeviceToken'].includes(r.reason));

export function createApnsClient(cfg, { connect = (origin) => http2.connect(origin), now = Date.now } = {}) {
  let jwt = null;
  // Apple wants a fresh provider token at least hourly, but not more than every 20 minutes.
  const providerToken = () => {
    if (jwt && now() - jwt.at < 40 * 60_000) return jwt.value;
    const head = b64url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }));
    const body = b64url(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(now() / 1000) }));
    const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(cfg.key), dsaEncoding: 'ieee-p1363' });
    jwt = { at: now(), value: `${head}.${body}.${b64url(sig)}` };
    return jwt.value;
  };

  const sessions = new Map();
  const sessionFor = (environment) => {
    const origin = HOSTS[environment];
    let s = sessions.get(origin);
    if (!s || s.closed || s.destroyed) {
      s = connect(origin);
      s.on('error', () => { /* surfaced per request */ });
      sessions.set(origin, s);
    }
    return s;
  };

  const request = (msg, environment) => new Promise((resolve) => {
    let session;
    try { session = sessionFor(environment); } catch { return resolve({ ok: false, status: 0, reason: 'ConnectionError' }); }
    const headers = {
      ':method': 'POST',
      ':path': `/3/device/${msg.token}`,
      authorization: `bearer ${providerToken()}`,
      'apns-topic': cfg.bundleId,
      'apns-push-type': msg.pushType || 'alert',
      'apns-priority': String(msg.priority ?? 10),
      'content-type': 'application/json',
    };
    if (msg.expiresAt) headers['apns-expiration'] = String(Math.floor(msg.expiresAt / 1000));
    if (msg.collapseId) headers['apns-collapse-id'] = msg.collapseId;
    let status = 0; let data = '';
    let req;
    try { req = session.request(headers); } catch { return resolve({ ok: false, status: 0, reason: 'ConnectionError' }); }
    req.setEncoding('utf8');
    req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.on('response', (h) => { status = h[':status']; });
    req.on('data', (c) => { data += c; });
    req.on('error', () => resolve({ ok: false, status: 0, reason: 'ConnectionError' }));
    req.on('end', () => {
      let reason = null;
      try { reason = JSON.parse(data || '{}').reason || null; } catch { /* no body */ }
      resolve({ ok: status === 200, status, reason });
    });
    req.end(JSON.stringify(msg.payload));
  });

  return {
    /**
     * messages: [{ token, environment, payload, pushType?, priority?, expiresAt?, collapseId? }]
     * Returns one result per message, in order: { ok, status, reason, environment }.
     * A token rejected as BadDeviceToken is retried on the other APNs host (development
     * builds use the sandbox, TestFlight and App Store builds use production).
     */
    async sendAll(messages) {
      try {
        return await Promise.all(messages.map(async (m) => {
          const first = m.environment === 'sandbox' ? 'sandbox' : 'production';
          let r = await request(m, first);
          let env = first;
          if (!r.ok && r.reason === 'BadDeviceToken') {
            env = first === 'sandbox' ? 'production' : 'sandbox';
            const retry = await request(m, env);
            if (retry.ok) r = retry; else env = first;
          }
          return { ...r, environment: env };
        }));
      } finally {
        for (const s of sessions.values()) { try { s.close(); } catch { /* already closed */ } }
        sessions.clear();
      }
    },
  };
}
