export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function addDays(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); }
export function dayKey(t) { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }

export function fmtTime(t) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function fmtTimeParts(t) {
  const s = fmtTime(t);
  const m = s.match(/^(.*?)\s?([AaPp]\.?[Mm]\.?)$/);
  return m ? { time: m[1], ampm: m[2].toUpperCase().replace(/\./g, '') } : { time: s, ampm: '' };
}
export function fmtDuration(ms, { short = false } = {}) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const total = Math.max(0, Math.round(ms / MIN));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (short || m === 0) return m === 0 ? `${h}h` : `${h}h ${m}m`;
  return `${h}h ${m}m`;
}
export function fmtHours(ms) {
  if (ms == null) return '—';
  return `${(ms / HOUR).toFixed(1)}h`;
}
export function relDay(t, now = Date.now()) {
  const d = startOfDay(t), today = startOfDay(now);
  if (d === today) return 'Today';
  if (d === addDays(today, -1)) return 'Yesterday';
  const sameYear = new Date(t).getFullYear() === new Date(now).getFullYear();
  return new Date(t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
export function shortDay(t) { return new Date(t).toLocaleDateString([], { weekday: 'narrow' }); }
export function monthDay(t) { return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }); }
export function ago(t, now = Date.now()) {
  const d = now - t;
  if (d < MIN) return 'just now';
  return `${fmtDuration(d)} ago`;
}
export function toLocalInput(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(s) { const t = new Date(s).getTime(); return Number.isFinite(t) ? t : null; }

export function phaseOf(t = Date.now()) {
  const h = new Date(t).getHours() + new Date(t).getMinutes() / 60;
  if (h >= 5 && h < 10) return 'dawn';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 20.5) return 'dusk';
  return 'night';
}
export function greeting(t = Date.now()) {
  const h = new Date(t).getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Good night';
}
