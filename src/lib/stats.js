// All analytics are computed client-side in the viewer's local timezone.
import { DAY, HOUR, addDays, startOfDay } from './time.js';

const OVERNIGHT_PROBE_HOUR = 3; // a gap that spans 3:00 AM is an overnight hold

export function isOvernight(a, b) {
  const probe = new Date(a);
  probe.setHours(OVERNIGHT_PROBE_HOUR, 0, 0, 0);
  if (probe.getTime() <= a) probe.setDate(probe.getDate() + 1);
  return probe.getTime() < b;
}

const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** Gaps between consecutive potty breaks (sorted events in). */
export function pottyGaps(events) {
  const potty = events.filter((e) => e.type === 'potty').sort((a, b) => a.occurredAt - b.occurredAt);
  const gaps = [];
  for (let i = 1; i < potty.length; i++) {
    const a = potty[i - 1].occurredAt, b = potty[i].occurredAt;
    gaps.push({ from: a, to: b, ms: b - a, overnight: isOvernight(a, b) });
  }
  return gaps;
}

export function lastOfType(events, type) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === type) return events[i];
  return null;
}

/** Water status: is the bowl currently up for the night? */
export function waterStatus(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'water_away') return { away: true, since: e.occurredAt };
    if (e.type === 'water_back') return { away: false, since: e.occurredAt };
  }
  return { away: false, since: null };
}

export function todaySummary(events, now = Date.now()) {
  const start = startOfDay(now);
  const today = events.filter((e) => e.occurredAt >= start && e.occurredAt <= now + HOUR);
  return {
    events: today,
    breaks: today.filter((e) => e.type === 'potty').length,
    accidents: today.filter((e) => e.type === 'accident').length,
    meals: today.filter((e) => e.type === 'meal').length,
    pees: today.filter((e) => e.type === 'potty' && e.pee).length,
    poops: today.filter((e) => e.type === 'potty' && e.poop).length,
  };
}

/**
 * Per-day + aggregate analytics for the last `days` days (including today).
 */
export function analyze(events, dog, days, now = Date.now()) {
  const goalBreaks = dog?.goalBreaks ?? 3;
  const goalHold = (dog?.goalHoldMinutes ?? 360) * 60 * 1000;
  const today = startOfDay(now);
  const start = addDays(today, -(days - 1));
  const sorted = [...events].sort((a, b) => a.occurredAt - b.occurredAt);
  const allGaps = pottyGaps(sorted);

  const perDay = [];
  for (let i = 0; i < days; i++) {
    const d0 = addDays(start, i), d1 = addDays(start, i + 1);
    const evs = sorted.filter((e) => e.occurredAt >= d0 && e.occurredAt < d1);
    const potty = evs.filter((e) => e.type === 'potty');
    const gaps = allGaps.filter((g) => g.to >= d0 && g.to < d1);
    const dayGaps = gaps.filter((g) => !g.overnight);
    const accidents = evs.filter((e) => e.type === 'accident').length;
    const hasData = evs.length > 0;
    const isToday = d0 === today;
    const metBreaks = potty.length > 0 && potty.length <= goalBreaks;
    let status = 'empty';
    if (hasData) status = metBreaks && accidents === 0 ? 'met' : accidents === 0 && potty.length <= goalBreaks + 1 ? 'close' : 'missed';
    if (isToday && hasData) status = accidents > 0 || potty.length > goalBreaks ? 'missed' : 'today';
    perDay.push({
      start: d0, isToday, hasData, status,
      breaks: potty.length, accidents,
      pee: potty.filter((e) => e.pee).length,
      poop: potty.filter((e) => e.poop).length,
      both: potty.filter((e) => e.pee && e.poop).length,
      meals: evs.filter((e) => e.type === 'meal').length,
      avgGap: mean(dayGaps.map((g) => g.ms)),
      longestGap: dayGaps.length ? Math.max(...dayGaps.map((g) => g.ms)) : null,
      events: evs,
    });
  }

  const inRange = sorted.filter((e) => e.occurredAt >= start);
  const gapsInRange = allGaps.filter((g) => g.to >= start);
  const dayGaps = gapsInRange.filter((g) => !g.overnight);
  const nightGaps = gapsInRange.filter((g) => g.overnight);
  const complete = perDay.filter((d) => d.hasData && !d.isToday);
  const potty = inRange.filter((e) => e.type === 'potty');
  const waterAway = inRange.filter((e) => e.type === 'water_away');

  // Streak: consecutive goal days ending yesterday (today counts if already met & no extra breaks possible to judge)
  let streak = 0;
  for (let i = perDay.length - 2; i >= 0; i--) {
    if (perDay[i].status === 'met') streak++; else break;
  }

  const avgMinuteOfDay = (ts) => {
    if (!ts.length) return null;
    const mins = ts.map((t) => { const d = new Date(t); let m = d.getHours() * 60 + d.getMinutes(); if (m < 12 * 60) m += 24 * 60; return m; });
    return mean(mins) % (24 * 60);
  };

  return {
    days, start, perDay, goalBreaks, goalHold,
    avgBreaks: mean(complete.map((d) => d.breaks)),
    avgGap: mean(dayGaps.map((g) => g.ms)),
    longestGap: dayGaps.length ? Math.max(...dayGaps.map((g) => g.ms)) : null,
    avgOvernight: mean(nightGaps.map((g) => g.ms)),
    holdsAtGoal: dayGaps.length ? dayGaps.filter((g) => g.ms >= goalHold).length / dayGaps.length : null,
    dayGapCount: dayGaps.length,
    totalAccidents: inRange.filter((e) => e.type === 'accident').length,
    accidentDays: perDay.filter((d) => d.accidents > 0).length,
    goalDays: perDay.filter((d) => d.status === 'met').length,
    trackedDays: perDay.filter((d) => d.hasData).length,
    completeDays: complete.length,
    streak,
    pottyCount: potty.length,
    both: potty.filter((e) => e.pee && e.poop).length,
    peeOnly: potty.filter((e) => e.pee && !e.poop).length,
    poopOnly: potty.filter((e) => !e.pee && e.poop).length,
    avgWaterAwayMinute: avgMinuteOfDay(waterAway.map((e) => e.occurredAt)),
  };
}

/** Compare a metric with the previous window of equal length. */
export function previousWindow(events, dog, days, now = Date.now()) {
  return analyze(events, dog, days, addDays(now, -days));
}

export function coachMessage(a, dog) {
  const name = dog?.name || 'Your pup';
  if (!a || a.pottyCount < 3) return { title: 'Start the log', body: `Log every potty break for a few days. Paws will learn ${name}’s rhythm and show you where to stretch.` };
  const goalH = a.goalHold / HOUR;
  if (a.avgGap != null && a.avgGap >= a.goalHold && (a.avgBreaks ?? 99) <= a.goalBreaks && a.totalAccidents === 0) {
    return { title: 'Goal reached', body: `${name} is holding ${goalH} hours with ${a.goalBreaks} breaks a day and no accidents. Keep the routine consistent.` };
  }
  if (a.avgGap != null && a.avgGap < a.goalHold) {
    const short = a.goalHold - a.avgGap;
    const mins = short > 2 * HOUR ? 30 : 15;
    return {
      title: `${Math.round((a.avgGap / a.goalHold) * 100)}% of the way to ${goalH}h holds`,
      body: `Daytime holds average ${(a.avgGap / HOUR).toFixed(1)}h. Try pushing each break ${mins} minutes later this week.`,
    };
  }
  if (a.totalAccidents > 0) return { title: 'Watch the accident windows', body: `${a.totalAccidents} accident${a.totalAccidents > 1 ? 's' : ''} this period. Check the rhythm chart for when they happen and add a break just before.` };
  return { title: 'Trim a break', body: `Holds look strong. Drop one break a day to work toward ${a.goalBreaks} per day.` };
}

export { DAY };
