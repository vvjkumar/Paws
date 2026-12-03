// Everything the server reads from the environment for the native app, in one place.
import { appleConfig } from './apple.js';
import { apnsConfig, createApnsClient } from './apns.js';

export function nativeOptions(env = process.env) {
  const apnsCfg = apnsConfig(env);
  return {
    apple: appleConfig(env),
    apns: apnsCfg ? createApnsClient(apnsCfg) : null,
    cronSecret: env.CRON_SECRET || null,
    appScheme: (env.APP_URL_SCHEME || 'paws').trim(),
    appleAppId: env.APPLE_APP_ID?.trim() || null,
    corsOrigins: (env.CORS_ORIGINS || 'capacitor://localhost').split(',').map((o) => o.trim()).filter(Boolean),
  };
}

export const describeNative = (o) =>
  `Apple sign-in: ${o.apple ? 'on' : 'off'}, push: ${o.apns ? 'on' : 'off'}, reminders cron: ${o.cronSecret ? 'on' : 'off'}`;
