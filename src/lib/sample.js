// Realistic 21-day house-training history that shows steady progress:
// early days have 6+ short-interval breaks and accidents, recent days are
// close to 3 breaks with ~5–6 hour holds.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

export function generateSampleEvents(days = 21, now = new Date()) {
  const r = rng(42);
  const out = [];
  const at = (d, h, m) => { const t = new Date(d); t.setHours(h, Math.round(m), 0, 0); return t.getTime(); };
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(now); day.setDate(day.getDate() - i); day.setHours(0, 0, 0, 0);
    const progress = 1 - i / (days - 1); // 0 → 1
    const wake = 6.4 + r() * 0.6;
    const isToday = i === 0;
    const cutoff = isToday ? now.getHours() + now.getMinutes() / 60 : 24;
    const push = (type, hour, extra = {}) => {
      if (hour > cutoff - 0.05) return;
      out.push({ type, occurredAt: at(day, Math.floor(hour), (hour % 1) * 60), pee: false, poop: false, note: '', ...extra });
    };

    if (i < days - 1) push('water_back', wake + 0.1);
    // Morning break, always pee + poop most days
    push('potty', wake, { pee: true, poop: r() > 0.25 });
    push('meal', wake + 0.6 + r() * 0.3, { note: 'Breakfast' });

    const gap = 2.5 + progress ** 0.8 * 4.1 + (r() - 0.5) * 0.6; // hours between daytime breaks
    let t = wake;
    let n = 0;
    while (t + gap < 21.3) {
      t += gap + (r() - 0.5) * 0.8;
      if (t > 21.5) break;
      n++;
      const poop = n === 1 ? r() > 0.4 : r() > 0.82;
      push('potty', t, { pee: true, poop, note: r() > 0.85 ? 'Long walk' : '' });
      // accidents taper off as training sticks
      if (r() < 0.45 * (1 - progress) ** 1.6) {
        push('accident', t - gap * (0.35 + r() * 0.3), { pee: true, poop: r() > 0.8, note: r() > 0.5 ? 'Living room rug' : 'By the back door' });
      }
    }
    push('meal', 17.2 + r() * 0.6, { note: 'Dinner' });
    const waterUp = 19.6 + (1 - progress) * 0.3 + r() * 0.6;
    push('water_away', waterUp);
    if (t < 21.4 - gap * 0.45) push('potty', Math.max(t + 1.2, 21.8 + r() * 0.5), { pee: true, poop: false, note: 'Last call' });
  }
  return out.sort((a, b) => a.occurredAt - b.occurredAt);
}
