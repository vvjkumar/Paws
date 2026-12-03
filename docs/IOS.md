# iOS app support

The server serves the website and an iOS app from the same API. Nothing here changes how the website works.

## How the app talks to the server

- Send `x-paws-client: app` on sign-in and registration. The response then includes `token` and **no cookie is set**. Send it back as `Authorization: Bearer <token>`. Store it in the Keychain.
- Every non-GET request still needs `x-paws: 1` (CSRF guard).
- Logging out (`POST /api/auth/logout`) invalidates that one token. Tokens last 60 days and slide forward while used.
- CORS allows only `CORS_ORIGINS` (default `capacitor://localhost`), with no credentials.

## Sign-in options

| Method | Endpoint |
|---|---|
| Username and password | `POST /api/auth/register`, `POST /api/auth/login` |
| Sign in with Apple | `POST /api/auth/apple` `{identityToken, rawNonce, fullName?, invite?}`. Send Apple the SHA-256 of `rawNonce` (hex) as the nonce. Requires `APPLE_BUNDLE_ID` |
| Google | Open `GET /api/auth/google/start?client=app&challenge=<base64url sha256 of verifier>` in `ASWebAuthenticationSession`. The callback redirects to `<APP_URL_SCHEME>://auth?code=...`. Redeem with `POST /api/auth/exchange {code, verifier}`. Codes live 2 minutes and work once; a wrong verifier burns the code |
| Add a password to an Apple/Google account | `PUT /api/auth/password {username, password}` |

`GET /api/config` reports `{google, apple}` so the app can show only the buttons that work.

## Push notifications

1. Create an APNs key (Apple Developer, Keys, enable Apple Push Notifications service). Download the `.p8` once.
2. Set `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` and `APNS_KEY` (the `.p8` text, with `\n` for newlines, or the file base64 encoded).
3. The app registers its token with `PUT /api/devices {token, environment: "sandbox"|"production", tz, appVersion}` after sign-in and whenever it changes. `DELETE /api/devices/:token` on sign-out. If the environment is wrong, the server retries on the other APNs host and remembers the right one.
4. Preferences: `PUT /api/me/notifications {hold, activity, quietStart, quietEnd}` (hours 0 to 23 in the device's time zone; quiet hours may wrap midnight; equal values mean none).

Two kinds of push:

- **Activity**: when someone logs an event, everyone else in the pack gets it (opt-out: `activity`).
- **Hold reminder**: 15 minutes before the dog's goal hold time is reached since the last potty break (opt-out: `hold`). Reminders live in the `dog_reminders` table and re-arm whenever a potty event is added, edited or deleted. One is sent once, dropped if over 2 hours stale, and skipped if a newer break was logged.

Dead tokens (HTTP 410 / `Unregistered`) are deleted automatically.

### Scheduling reminders

Reminders are only sent when something calls `GET /api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>`. It is safe to call every minute, from several places, or twice at once.

Vercel Cron on the Hobby plan runs at most once a day, so it cannot do this. Options:

1. A free external pinger (for example cron-job.org) hitting the URL every minute with the header. Works on any plan.
2. Vercel Pro: add `crons` to `vercel.json` (`"schedule": "* * * * *"`). Vercel sends `Authorization: Bearer $CRON_SECRET` itself when `CRON_SECRET` is set.

## Widget

`GET /api/widget?tz=America/Chicago` returns everything a Home Screen widget needs in one small response: dog name, last potty time, when the goal hold is reached, today's counts (in the given time zone) and water state. The widget extension reads the Keychain token from a shared App Group and calls this endpoint from its timeline provider. Widgets refresh on iOS's schedule, so also reload the timeline from the app after each log.

## Universal links

Set `APPLE_APP_ID` to `TEAMID.bundle.id`. The server then serves `/.well-known/apple-app-site-association` for `/join/*`, so a pack invite link opens the app when it's installed.

## Checklist once the Apple developer account exists

1. Pick the final app name and bundle ID (the bundle ID can't change later).
2. Register the App ID with Sign in with Apple, Push Notifications, Associated Domains and an App Group (for the widget).
3. Create the APNs key and set the env vars above on Vercel, plus `CRON_SECRET`, and set up the scheduler.
4. Wrap the web app with Capacitor, add the widget extension, build in Xcode, upload to TestFlight.
