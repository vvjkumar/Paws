// Google sign-in via the OAuth 2.0 authorization-code flow with PKCE.
// Server-side redirects work in Safari and in an iPhone Home Screen app,
// and need no third-party script on the page.
import { randomBytes, createHash } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export const OAUTH_COOKIE = 'paws_oauth';

export function googleConfig(env = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const publicUrl = env.PUBLIC_URL?.trim().replace(/\/+$/, '') || null;
  // With a PUBLIC_URL, sign-in always starts on that host, so the state cookie and
  // Google's callback land on the same domain (Vercel serves several hostnames).
  return { clientId, clientSecret, publicUrl, canonicalHost: publicUrl ? new URL(publicUrl).host : null };
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

export function redirectUri(cfg, req) {
  const origin = cfg.publicUrl || `${req.protocol}://${req.get('host')}`;
  return `${origin}/api/auth/google/callback`;
}

/** Build the Google consent URL plus the transient state we keep in a cookie. */
export function beginGoogleAuth(cfg, req, { mode, invite, appChallenge = null }) {
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(cfg, req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  const cookie = b64url(JSON.stringify({ state, nonce, verifier, mode, invite: invite || null, appChallenge, t: Date.now() }));
  return { url: `${AUTH_URL}?${params}`, cookie };
}

export function readOAuthCookie(value) {
  try { return JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8')); } catch { return null; }
}

/**
 * Exchange the authorization code for tokens and return the verified identity.
 * The ID token arrives straight from Google's token endpoint over TLS, so per
 * OpenID Connect Core §3.1.3.7 the signature check may be skipped; we still
 * validate issuer, audience, expiry, nonce and email verification.
 */
export async function finishGoogleAuth(cfg, req, { code, saved, fetchImpl = fetch }) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri(cfg, req),
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) throw new Error('Google sign-in failed. Please try again.');
  const { id_token: idToken } = await res.json();
  const [, payloadB64] = String(idToken || '').split('.');
  let claims;
  try { claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')); } catch { claims = null; }
  if (!claims) throw new Error('Google sign-in failed. Please try again.');
  if (!ISSUERS.has(claims.iss) || claims.aud !== cfg.clientId) throw new Error('Google sign-in could not be verified.');
  if (!claims.exp || claims.exp * 1000 < Date.now() - 60_000) throw new Error('Google sign-in expired. Please try again.');
  if (claims.nonce !== saved.nonce) throw new Error('Google sign-in could not be verified.');
  if (!claims.sub) throw new Error('Google sign-in failed. Please try again.');
  if (claims.email && claims.email_verified === false) throw new Error('Please verify your Google email address first.');
  return {
    sub: String(claims.sub),
    email: claims.email || null,
    name: claims.given_name || claims.name || (claims.email ? claims.email.split('@')[0] : 'Google user'),
  };
}
