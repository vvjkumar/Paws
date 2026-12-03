// Push notifications: pack activity ("Alex logged a meal") and hold reminders
// ("Finn's break is coming up"). Reminders live in a small queue table so they
// fire on time even when nobody has the app open; a scheduler calls dispatchDue().
import { inQuietHours } from './tz.js';
import { isDeadToken } from './apns.js';

export const REMIND_LEAD_MS = 15 * 60_000; // nudge this long before the goal hold is reached
const STALE_MS = 2 * 60 * 60_000;          // a reminder this overdue is no longer useful
const ACTIVITY_TTL_MS = 15 * 60_000;
const REMINDER_TTL_MS = 60 * 60_000;

const fmtHold = (ms) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`;
};
const what = (e) => (e.pee && e.poop ? 'pee and poop' : e.poop ? 'poop' : 'pee');

export function activityText(dogName, actor, e) {
  switch (e.type) {
    case 'potty': return { title: `${dogName} went potty`, body: `${actor} logged ${what(e)}.` };
    case 'meal': return { title: `${dogName} ate`, body: `${actor} logged a meal.` };
    case 'accident': return { title: `Accident for ${dogName}`, body: `${actor} logged ${what(e)}.` };
    case 'water_away': return { title: 'Water is up for the night', body: `${actor} picked up ${dogName}’s water.` };
    case 'water_back': return { title: 'Water is back down', body: `${actor} put ${dogName}’s water back.` };
    default: return null;
  }
}

/**
 * @param db         from createDb()
 * @param apns       from createApnsClient(), or null when push isn't configured
 * @param background (promise) => void, keeps work alive after the response (waitUntil on Vercel)
 */
export function createPush({ db, apns, background = (p) => { p.catch((e) => console.error('push failed', e)); }, now = Date.now }) {
  /** Keep one reminder per dog, counted from the most recent potty break. */
  async function scheduleReminder(x, dogId) {
    const last = await x.get(`SELECT MAX(occurred_at) AS at FROM events WHERE dog_id = $1 AND type = 'potty'`, [dogId]);
    const dog = await x.get('SELECT goal_hold_minutes FROM dogs WHERE id = $1', [dogId]);
    if (!dog || last?.at == null) { await x.run('DELETE FROM dog_reminders WHERE dog_id = $1', [dogId]); return; }
    const due = last.at + dog.goal_hold_minutes * 60_000 - REMIND_LEAD_MS;
    // Unchanged anchor and due time keep their sent flag, so editing a note never re-sends.
    await x.run(`INSERT INTO dog_reminders (dog_id, due_at, anchor_at, sent_at) VALUES ($1, $2, $3, NULL)
                 ON CONFLICT (dog_id) DO UPDATE SET due_at = EXCLUDED.due_at, anchor_at = EXCLUDED.anchor_at,
                   sent_at = CASE WHEN dog_reminders.anchor_at = EXCLUDED.anchor_at AND dog_reminders.due_at = EXCLUDED.due_at
                                  THEN dog_reminders.sent_at ELSE NULL END`, [dogId, due, last.at]);
  }

  /** Send one alert to the pack's devices that opted in and aren't in quiet hours. */
  async function send({ dogId, kind, exceptUserId = null, title, body, ttlMs, extra = {} }) {
    if (!apns) return { sent: 0, failed: 0, pruned: 0 };
    const t = now();
    const rows = await db.all(`SELECT d.id, d.token, d.environment, d.tz, u.id AS user_id, u.push_hold, u.push_activity, u.quiet_start, u.quiet_end
                               FROM dog_members m JOIN users u ON u.id = m.user_id JOIN devices d ON d.user_id = u.id
                               WHERE m.dog_id = $1`, [dogId]);
    const targets = rows.filter((r) => r.user_id !== exceptUserId
      && (kind === 'hold' ? r.push_hold : r.push_activity)
      && !inQuietHours(t, r.tz, r.quiet_start, r.quiet_end));
    if (!targets.length) return { sent: 0, failed: 0, pruned: 0 };
    const payload = { aps: { alert: { title, body }, sound: 'default', 'thread-id': `dog-${dogId}` }, kind, dogId, ...extra };
    const results = await apns.sendAll(targets.map((r) => ({ token: r.token, environment: r.environment, payload, expiresAt: t + ttlMs })));
    let sent = 0; let failed = 0; let pruned = 0;
    for (let i = 0; i < targets.length; i++) {
      const r = results[i]; const dev = targets[i];
      if (r.ok) {
        sent += 1;
        if (r.environment !== dev.environment) await db.run('UPDATE devices SET environment = $1 WHERE id = $2', [r.environment, dev.id]);
      } else {
        failed += 1;
        if (isDeadToken(r)) {
          await db.run('DELETE FROM devices WHERE id = $1', [dev.id]);
          pruned += 1;
        }
      }
    }
    return { sent, failed, pruned };
  }

  /** Tell the rest of the pack what just got logged. Runs after the response is sent. */
  function notifyActivity({ dog, event, actorId }) {
    if (!apns) return;
    background((async () => {
      const actor = await db.get('SELECT username, display_name FROM users WHERE id = $1', [actorId]);
      const name = (actor?.display_name || actor?.username || 'Someone').split(' ')[0];
      const text = activityText(dog.name, name, event);
      if (text) await send({ dogId: dog.id, kind: 'activity', exceptUserId: actorId, ...text, ttlMs: ACTIVITY_TTL_MS, extra: { eventId: event.id } });
    })());
  }

  /** Called by the scheduler (about once a minute). Safe to call concurrently and repeatedly. */
  async function dispatchDue() {
    if (!apns) return { configured: false, due: 0, sent: 0, skipped: 0 };
    const t = now();
    const claimed = await db.all(`UPDATE dog_reminders SET sent_at = $1
                                  WHERE dog_id IN (SELECT dog_id FROM dog_reminders WHERE sent_at IS NULL AND due_at <= $1
                                                   ORDER BY due_at LIMIT 100 FOR UPDATE SKIP LOCKED)
                                  RETURNING dog_id, due_at, anchor_at`, [t]);
    let sent = 0; let skipped = 0;
    for (const r of claimed) {
      if (t - r.due_at > STALE_MS) { skipped += 1; continue; }
      const dog = await db.get('SELECT id, name, goal_hold_minutes FROM dogs WHERE id = $1', [r.dog_id]);
      const latest = await db.get(`SELECT MAX(occurred_at) AS at FROM events WHERE dog_id = $1 AND type = 'potty'`, [r.dog_id]);
      if (!dog || latest?.at !== r.anchor_at) { skipped += 1; continue; }
      const out = await send({
        dogId: dog.id, kind: 'hold', ttlMs: REMINDER_TTL_MS,
        title: `${dog.name}’s break is coming up`,
        body: `${fmtHold(t - r.anchor_at)} since the last potty break. Goal hold: ${fmtHold(dog.goal_hold_minutes * 60_000)}.`,
      });
      sent += out.sent;
    }
    return { configured: true, due: claimed.length, sent, skipped };
  }

  return { scheduleReminder, notifyActivity, dispatchDue };
}
