// Minimal JWT verification (RS256) against a remote JWKS, using only node:crypto.
import { createPublicKey, verify } from 'node:crypto';

const parse = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** Fetches a JWKS document and caches it; refetches once if a token names an unknown key (rotation). */
export function createJwksCache(url, { fetchImpl = fetch, ttlMs = 60 * 60 * 1000 } = {}) {
  let cached = null;
  const load = async () => {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error('Could not load signing keys.');
    const { keys } = await res.json();
    cached = { keys: Array.isArray(keys) ? keys : [], at: Date.now() };
    return cached.keys;
  };
  return {
    async find(kid) {
      const fresh = cached && Date.now() - cached.at < ttlMs;
      let key = (fresh ? cached.keys : await load()).find((k) => k.kid === kid);
      // Unknown key id: keys may have rotated. Refresh, but at most once a minute.
      if (!key && fresh && Date.now() - cached.at > 60_000) key = (await load()).find((k) => k.kid === kid);
      return key || null;
    },
  };
}

/**
 * Verifies signature, expiry, issuer and audience. Returns the claims or throws.
 * Error messages are generic on purpose; callers show their own text.
 */
export async function verifyJwt(token, { jwks, issuers, audiences, now = Date.now() }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed');
  let header; let claims;
  try { header = parse(parts[0]); claims = parse(parts[1]); } catch { throw new Error('malformed'); }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('unsupported algorithm');
  const jwk = await jwks.find(header.kid);
  if (!jwk) throw new Error('unknown key');
  const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('bad signature');
  if (!issuers.includes(claims.iss)) throw new Error('wrong issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => audiences.includes(a))) throw new Error('wrong audience');
  if (!claims.exp || claims.exp * 1000 < now - 60_000) throw new Error('expired');
  if (claims.nbf && claims.nbf * 1000 > now + 60_000) throw new Error('not yet valid');
  return claims;
}
