// Sign in with Apple (native iOS): verify the identity token the app gets from Apple.
import { createHash } from 'node:crypto';
import { createJwksCache, verifyJwt } from './jwt.js';

const KEYS_URL = 'https://appleid.apple.com/auth/keys';
const ISSUER = 'https://appleid.apple.com';

export function appleConfig(env = process.env) {
  const bundleId = env.APPLE_BUNDLE_ID?.trim();
  if (!bundleId) return null;
  return { audiences: [bundleId], appId: env.APPLE_APP_ID?.trim() || null };
}

/** Returns async (identityToken, rawNonce) => { sub, email, emailVerified, privateRelay }. */
export function createAppleVerifier(cfg, { fetchImpl = fetch } = {}) {
  const jwks = createJwksCache(KEYS_URL, { fetchImpl });
  return async (identityToken, rawNonce) => {
    const claims = await verifyJwt(identityToken, { jwks, issuers: [ISSUER], audiences: cfg.audiences });
    // The app hashes its random nonce before giving it to Apple; Apple echoes the hash.
    const hashed = createHash('sha256').update(rawNonce).digest('hex');
    if (claims.nonce !== hashed && claims.nonce !== rawNonce) throw new Error('nonce mismatch');
    if (!claims.sub) throw new Error('no subject');
    return {
      sub: String(claims.sub),
      email: claims.email || null,
      emailVerified: claims.email_verified === true || claims.email_verified === 'true',
      privateRelay: claims.is_private_email === true || claims.is_private_email === 'true',
    };
  };
}
