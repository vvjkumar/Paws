# 🐾 Paws

A premium, mobile-first house-training tracker for your dog. Log potty breaks (pee, poop, or both in one break), meals, accidents, and when the water bowl goes up for the night. Paws tracks the clock since the last break and shows progress toward your goal (default: **6-hour holds, 3 breaks a day**).

Designed for iPhone: Montserrat type, warm ivory and forest-green palette, illustrated landscapes that follow the time of day (sunrise, day, sunset, night), automatic dark mode, and Add-to-Home-Screen support.

## Features

- **Accounts:** username + password (scrypt-hashed) or **Sign in with Google**, httpOnly session cookies, rate-limited auth, CSRF header guard. Password accounts can connect Google later from Profile.
- **Packs:** several logins share one dog. Anyone in the pack can create an invite link (`/join/ABCD-2345`, valid 7 days, resettable). New people sign up (password or Google) straight into the pack; existing users can enter the code. Every entry records who logged it. The owner can remove people; if the owner leaves, ownership passes to the next member. The app re-syncs every 30 seconds, on tab switch, and when it returns to the foreground.
- **Onboarding:** account, name, photo upload (cropped and resized on-device), breed and birthday, goals.
- **Today:** live "holding it" ring toward the hold goal, today's breaks vs goal, accidents, pee/poop counts, water status, quick-log tiles, weekly coach tip, today's timeline.
- **Logging:** potty (pee/poop toggles, both allowed in one break), accident, meal, water up / water back. Time presets (now, 5/15/30 min ago) or a custom time. Tap any entry to edit or delete.
- **History:** day-by-day timeline with filters, each break shows how long the dog held it.
- **Insights (7 / 14 / 30 days):** goal days and streak, breaks per day vs goal, average time between breaks and longest hold, daily rhythm chart, pee/poop split, overnight hold and average water-up time, comparisons with the prior period.

Analytics are computed in the browser's local timezone. A gap between breaks that spans 3:00 AM counts as an overnight hold and is kept out of the daytime averages.

## Run it

Requires Node 22+. Data lives in Postgres. Without a `DATABASE_URL`, the server runs an embedded Postgres ([PGlite](https://pglite.dev)) in `./data/pglite`, so local development needs no database setup.

```bash
npm install
npm run build
npm start            # http://localhost:3000
```

Development (API on :3000, Vite with hot reload on :5173):

```bash
npm run dev:server   # terminal 1
npm run dev:web      # terminal 2 → open http://localhost:5173 (or your LAN IP on your iPhone)
```

Tests: `npm test` (embedded Postgres). To run them against a real server: `TEST_DATABASE_URL=postgres://user@host:5432/postgres npm test` (each test creates its own database).

## Deploy

### Vercel (recommended)

The Vite build is served from Vercel's CDN, and `api/index.js` runs the Express API as one Vercel Function (`vercel.json` routes `/api/*` to it and everything else to the app).

1. Import the GitHub repo into Vercel. The framework (Vite), build command and output folder come from `vercel.json`.
2. In the project, open **Storage → Create Database → Neon (Postgres)** and connect it to the project for all environments. This sets `DATABASE_URL`.
3. Redeploy. Tables are created automatically on the first request (migrations are versioned and guarded by a Postgres advisory lock).
4. Optional: add the Google variables below and set `PUBLIC_URL` to your production URL.

`GET /api/health` returns `{"ok":true}` once the database is reachable.

### Docker / any Node host

```bash
docker build -t paws .
docker run -p 3000:3000 -v paws-data:/data paws                          # embedded Postgres in /data
docker run -p 3000:3000 -e DATABASE_URL=postgres://... paws              # or an external Postgres
```

Serve over HTTPS (cookies are `Secure` in production; set `INSECURE_COOKIES=1` only for local HTTP testing).

On iPhone, open the site in Safari → Share → **Add to Home Screen** for the full-screen app.

| Env var | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `DATABASE_URL` | | Postgres connection string (`POSTGRES_URL` also works). Set automatically by the Neon integration on Vercel |
| `PGLITE_DIR` | `./data/pglite` | Where the embedded Postgres keeps data when there is no `DATABASE_URL` |
| `NODE_ENV` | | `production` enables Secure cookies |
| `GOOGLE_CLIENT_ID` | | Enables Google sign-in (with the secret) |
| `GOOGLE_CLIENT_SECRET` | | |
| `PUBLIC_URL` | request host | e.g. `https://paws.example.com`, used for the Google redirect URI |
| `APPLE_BUNDLE_ID` | | Enables Sign in with Apple for the iOS app (see [docs/IOS.md](docs/IOS.md)) |
| `APPLE_APP_ID` | | `TEAMID.bundle.id`, serves the universal-links file so invite links open the app |
| `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_KEY`, `APNS_BUNDLE_ID` | | Enable push notifications (all four needed) |
| `CRON_SECRET` | | Protects `GET /api/cron/reminders`, which a scheduler hits every minute |
| `APP_URL_SCHEME` | `paws` | Custom URL scheme the iOS app registers for the Google sign-in handoff |
| `CORS_ORIGINS` | `capacitor://localhost` | Comma-separated origins allowed to call the API from the native app |

### Turning on Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure the OAuth consent screen (External; scopes `openid`, `email`, `profile`), then publish it so it isn't limited to test users.
2. Create an **OAuth client ID** of type **Web application**.
3. Add the authorized redirect URI `https://YOUR_DOMAIN/api/auth/google/callback` (and `http://localhost:3000/api/auth/google/callback` for local testing).
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_URL`, then restart. The Google button appears automatically; without these variables it stays hidden.

Sign-in uses the server-side authorization-code flow with PKCE, state and nonce checks, so it works in Safari and from an iPhone Home Screen app without loading any Google script.

The same API serves the website (httpOnly cookie) and the iOS app (Bearer token, `x-paws-client: app`). See [docs/IOS.md](docs/IOS.md) for the app API, push notifications, the widget endpoint and what to do once the Apple developer account exists.

Schema changes are versioned migrations in `server/db.js` and apply automatically on start.

## Demo build

`npm run build:demo` outputs `dist-demo/`, a static build that stores everything in the browser's localStorage (no server) and adds an "Explore with a sample pup" option with three weeks of sample data and a second sample pack member. Invites work between accounts on the same device; Google sign-in needs the real server.

## Project layout

```
api/           Vercel Function entry point
server/        Express API, Postgres schema and drivers (pg, PGlite), auth, tests
src/api/       http client (real) and localStorage adapter (demo)
src/lib/       time formatting, analytics, sample data, image resize
src/components Scene (illustrations), charts, sheets, timeline, icons
src/screens/   Welcome, Onboarding, Home, History, Insights, Profile
```
