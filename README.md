# 🐾 Paws

A premium, mobile-first house-training tracker for your dog. Log potty breaks (pee, poop, or both in one break), meals, accidents, and when the water bowl goes up for the night. Paws tracks the clock since the last break and shows progress toward your goal (default: **6-hour holds, 3 breaks a day**).

Designed for iPhone: Montserrat type, warm ivory and forest-green palette, illustrated landscapes that follow the time of day (sunrise, day, sunset, night), automatic dark mode, and Add-to-Home-Screen support.

## Features

- **Accounts:** username + password (scrypt-hashed), httpOnly session cookies, rate-limited auth, CSRF header guard.
- **Onboarding:** account, name, photo upload (cropped and resized on-device), breed and birthday, goals.
- **Today:** live "holding it" ring toward the hold goal, today's breaks vs goal, accidents, pee/poop counts, water status, quick-log tiles, weekly coach tip, today's timeline.
- **Logging:** potty (pee/poop toggles, both allowed in one break), accident, meal, water up / water back. Time presets (now, 5/15/30 min ago) or a custom time. Tap any entry to edit or delete.
- **History:** day-by-day timeline with filters, each break shows how long the dog held it.
- **Insights (7 / 14 / 30 days):** goal days and streak, breaks per day vs goal, average time between breaks and longest hold, daily rhythm chart, pee/poop split, overnight hold and average water-up time, comparisons with the prior period.

Analytics are computed in the browser's local timezone. A gap between breaks that spans 3:00 AM counts as an overnight hold and is kept out of the daytime averages.

## Run it

Requires Node 22.13+ (uses the built-in `node:sqlite`, no native modules).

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

Tests: `npm test`

## Deploy

```bash
docker build -t paws .
docker run -p 3000:3000 -v paws-data:/data paws
```

Works on any host that runs a container with a persistent disk (Render, Railway, Fly.io). Mount a volume at `/data`; the SQLite database lives at `/data/paws.db`. Serve over HTTPS (cookies are `Secure` in production; set `INSECURE_COOKIES=1` only for local HTTP testing).

On iPhone, open the site in Safari → Share → **Add to Home Screen** for the full-screen app.

| Env var | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `DATABASE_PATH` | `./data/paws.db` | SQLite file |
| `NODE_ENV` | | `production` enables Secure cookies |

## Demo build

`npm run build:demo` outputs `dist-demo/`, a static build that stores everything in the browser's localStorage (no server) and adds an "Explore with a sample pup" option with three weeks of sample data.

## Project layout

```
server/        Express API, SQLite schema, auth, tests
src/api/       http client (real) and localStorage adapter (demo)
src/lib/       time formatting, analytics, sample data, image resize
src/components Scene (illustrations), charts, sheets, timeline, icons
src/screens/   Welcome, Onboarding, Home, History, Insights, Profile
```
