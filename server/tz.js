// Time zone helpers (IANA names such as "America/Chicago") using only Intl.
export function isValidTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

function parts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  });
  const o = {};
  for (const p of f.formatToParts(ms)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}

const offsetMs = (ms, tz) => {
  const p = parts(ms, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
};

export const localHour = (ms, tz) => parts(ms, tz).hour;

/** Epoch ms of local midnight for the day containing `ms` in `tz`. */
export function startOfDayInTz(ms, tz) {
  const p = parts(ms, tz);
  const localMidnight = Date.UTC(p.year, p.month - 1, p.day);
  const first = localMidnight - offsetMs(ms, tz);
  return localMidnight - offsetMs(first, tz); // second pass handles a DST change since midnight
}

/** Quiet hours are [start, end) in local time and may wrap midnight. start === end means none. */
export function inQuietHours(ms, tz, start, end) {
  if (start === end) return false;
  const h = localHour(ms, isValidTz(tz) ? tz : 'UTC');
  return start < end ? h >= start && h < end : h >= start || h < end;
}
