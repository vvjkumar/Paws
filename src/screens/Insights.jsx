import { useMemo, useState } from 'react';
import { analyze, previousWindow } from '../lib/stats.js';
import { fmtDuration, HOUR, monthDay } from '../lib/time.js';
import { BreaksChart, HoldChart, RhythmChart, ProportionRows, Legend } from '../components/Charts.jsx';
import { IconFlame, IconTarget, IconDrop, IconPoop, IconMoon, IconWaterOff, IconCheck } from '../components/Icons.jsx';

const RANGES = [7, 14, 30];

function Delta({ cur, prev, better = 'down', fmt = (v) => v.toFixed(1) }) {
  if (cur == null || prev == null) return null;
  const diff = cur - prev;
  if (Math.abs(diff) < 1e-9) return <span className="delta flat">same as before</span>;
  const good = better === 'down' ? diff < 0 : diff > 0;
  return <span className={`delta ${good ? 'good' : 'bad'}`}>{diff > 0 ? '▲' : '▼'} {fmt(Math.abs(diff))} vs prior</span>;
}

function Kpi({ label, value, goal, children }) {
  return (
    <div className="card kpi">
      <p className="eyebrow">{label}</p>
      <p className="kpi-value tnum">{value}</p>
      {goal && <p className="small">Goal {goal}</p>}
      {children}
    </div>
  );
}

function Meter({ label, value, sub }) {
  const pct = value == null ? 0 : Math.round(value * 100);
  return (
    <div className="meter">
      <div className="row between">
        <span style={{ fontSize: 14, fontWeight: 600 }}>{label}</span>
        <span className="tnum" style={{ fontSize: 15, fontWeight: 700 }}>{value == null ? '—' : `${pct}%`}</span>
      </div>
      <div className="meter-track"><div className="meter-fill" style={{ width: `${pct}%` }} /></div>
      {sub && <p className="small" style={{ marginTop: 6 }}>{sub}</p>}
    </div>
  );
}

function minuteLabel(m) {
  if (m == null) return '—';
  const d = new Date(); d.setHours(Math.floor(m / 60), Math.round(m % 60), 0, 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function Insights({ dog, events, now }) {
  const [days, setDays] = useState(7);
  const a = useMemo(() => analyze(events, dog, days, now), [events, dog, days, now]);
  const prev = useMemo(() => previousWindow(events, dog, days, now), [events, dog, days, now]);
  const idx = RANGES.indexOf(days);
  const goalH = dog.goalHoldMinutes / 60;

  const ratingDays = a.perDay.filter((d) => d.hasData && !d.isToday);
  const breaksOk = ratingDays.length ? ratingDays.filter((d) => d.breaks <= dog.goalBreaks).length / ratingDays.length : null;
  const noAccident = ratingDays.length ? ratingDays.filter((d) => d.accidents === 0).length / ratingDays.length : null;

  const empty = a.pottyCount === 0;

  return (
    <div className="screen">
      <header className="page-header">
        <p className="eyebrow">{monthDay(a.start)} – {monthDay(now)}</p>
        <h1 className="h1">Insights</h1>
      </header>

      <div className="pad" style={{ marginTop: 14 }}>
        <div className="segmented" role="group" aria-label="Range">
          <span className="thumb" style={{ width: `calc((100% - 8px) / 3)`, transform: `translateX(${idx * 100}%)` }} />
          {RANGES.map((r) => (
            <button key={r} aria-pressed={days === r} onClick={() => setDays(r)}>{r} days</button>
          ))}
        </div>

        {empty ? (
          <div className="empty card" style={{ marginTop: 24 }}>
            <span className="ev-icon ev-potty" style={{ margin: '0 auto 12px' }}><IconTarget size={22} /></span>
            <p className="h3">Insights unlock as you log</p>
            <p className="small" style={{ marginTop: 4 }}>After a day or two of potty breaks you’ll see holds, rhythm and progress here.</p>
          </div>
        ) : (
          <>
            {/* Goal hero */}
            <section className="card-feature goal-hero fade-up" style={{ marginTop: 18 }}>
              <div className="row between" style={{ alignItems: 'flex-start' }}>
                <div>
                  <p className="eyebrow">Goal days</p>
                  <p className="goal-big tnum">{a.goalDays}<span>/{a.completeDays || 0}</span></p>
                  <p className="body" style={{ marginTop: 2, fontSize: 13 }}>≤ {dog.goalBreaks} breaks and zero accidents</p>
                </div>
                <div className="streak">
                  <IconFlame size={20} />
                  <span className="tnum">{a.streak}</span>
                  <small>day streak</small>
                </div>
              </div>
              <div className="day-dots" aria-label="Daily goal status" style={{ gridTemplateColumns: `repeat(${Math.min(14, a.perDay.length)}, 1fr)` }}>
                {a.perDay.slice(-14).map((d) => (
                  <span key={d.start} className={`dd ${d.status}`} title={`${monthDay(d.start)}: ${d.status}`}>
                    {d.status === 'met' && <IconCheck size={10} sw={3.2} />}
                  </span>
                ))}
              </div>
              <div className="dd-legend">
                <span><i className="dd met" />Met</span><span><i className="dd close" />Close</span><span><i className="dd missed" />Missed</span><span><i className="dd today" />Today</span>
              </div>
            </section>

            {/* KPIs */}
            <section className="kpi-grid fade-up delay-1">
              <Kpi label="Breaks / day" value={a.avgBreaks != null ? a.avgBreaks.toFixed(1) : '—'} goal={`${dog.goalBreaks}`}>
                <Delta cur={a.avgBreaks} prev={prev.avgBreaks} better="down" />
              </Kpi>
              <Kpi label="Time between" value={a.avgGap ? fmtDuration(a.avgGap) : '—'} goal={`${goalH}h`}>
                <Delta cur={a.avgGap} prev={prev.avgGap} better="up" fmt={(v) => fmtDuration(v)} />
              </Kpi>
              <Kpi label="Longest hold" value={a.longestGap ? fmtDuration(a.longestGap) : '—'}>
                <p className="small">daytime, this period</p>
              </Kpi>
              <Kpi label="Accidents" value={a.totalAccidents}>
                <Delta cur={a.totalAccidents} prev={prev.totalAccidents} better="down" fmt={(v) => String(Math.round(v))} />
              </Kpi>
            </section>

            {/* Progress meters */}
            <section className="card card-lg card-pad section fade-up delay-2">
              <div className="section-head" style={{ marginBottom: 16 }}>
                <h2 className="h3">Progress to goal</h2>
                <span className="small">{a.completeDays} full day{a.completeDays === 1 ? '' : 's'}</span>
              </div>
              <div className="stack" style={{ gap: 18 }}>
                <Meter label={`Holds of ${goalH}h or more`} value={a.holdsAtGoal}
                  sub={a.dayGapCount ? `${Math.round((a.holdsAtGoal || 0) * a.dayGapCount)} of ${a.dayGapCount} daytime holds` : 'No daytime holds yet'} />
                <Meter label={`Days with ≤ ${dog.goalBreaks} breaks`} value={breaksOk} />
                <Meter label="Accident-free days" value={noAccident} />
              </div>
            </section>

            {/* Breaks per day */}
            <section className="card card-lg chart-card section fade-up delay-3">
              <div className="chart-head">
                <div>
                  <h2 className="h3">Potty breaks per day</h2>
                  <p className="small">Tap a day for details</p>
                </div>
                <p className="chart-big tnum">{a.avgBreaks != null ? a.avgBreaks.toFixed(1) : '—'}<span>avg</span></p>
              </div>
              <BreaksChart data={a.perDay} goal={dog.goalBreaks} />
              <Legend items={[
                { label: 'Breaks', color: 'var(--c-potty)', shape: 'square' },
                { label: 'Accident', color: 'var(--c-accident)', shape: 'diamond' },
                { label: 'Goal', color: 'var(--gold)', shape: 'line', dash: true },
              ]} />
            </section>

            {/* Time between breaks */}
            <section className="card card-lg chart-card section fade-up delay-4">
              <div className="chart-head">
                <div>
                  <h2 className="h3">Time between breaks</h2>
                  <p className="small">Daytime average; whisker is the longest hold</p>
                </div>
                <p className="chart-big tnum">{a.avgGap ? (a.avgGap / HOUR).toFixed(1) : '—'}<span>hrs</span></p>
              </div>
              <HoldChart data={a.perDay} goalMs={dog.goalHoldMinutes * 60 * 1000} />
            </section>

            {/* Rhythm */}
            <section className="card card-lg chart-card section fade-up delay-5">
              <div className="chart-head">
                <div>
                  <h2 className="h3">Daily rhythm</h2>
                  <p className="small">When things happen. Tap a row.</p>
                </div>
              </div>
              <RhythmChart data={a.perDay} />
              <Legend items={[
                { label: 'Potty', color: 'var(--c-potty)' },
                { label: 'Accident', color: 'var(--c-accident)', shape: 'diamond' },
                { label: 'Meal', color: 'var(--c-meal)', shape: 'square' },
              ]} />
            </section>

            {/* Pee & poop + overnight */}
            <section className="split-2 section fade-up delay-6">
              <div className="card card-lg card-pad">
                <h2 className="h3">Pee & poop</h2>
                <p className="small" style={{ marginBottom: 16 }}>{a.pottyCount} breaks this period</p>
                <ProportionRows total={a.pottyCount} rows={[
                  { label: 'Both in one break', value: a.both, icon: <span className="row" style={{ gap: 0 }}><IconDrop size={14} sw={2.2} style={{ color: 'var(--gold)' }} /><IconPoop size={14} sw={2} style={{ color: 'var(--brown)' }} /></span> },
                  { label: 'Pee only', value: a.peeOnly, icon: <IconDrop size={14} sw={2.2} style={{ color: 'var(--gold)' }} /> },
                  { label: 'Poop only', value: a.poopOnly, icon: <IconPoop size={14} sw={2} style={{ color: 'var(--brown)' }} /> },
                ]} />
              </div>
              <div className="card card-lg card-pad night-card">
                <h2 className="h3">Overnight</h2>
                <div className="night-row">
                  <span className="ev-icon ev-water" style={{ width: 38, height: 38 }}><IconWaterOff size={18} /></span>
                  <div>
                    <p className="night-num tnum">{minuteLabel(a.avgWaterAwayMinute)}</p>
                    <p className="small">water up, on average</p>
                  </div>
                </div>
                <div className="night-row">
                  <span className="ev-icon ev-potty" style={{ width: 38, height: 38 }}><IconMoon size={18} /></span>
                  <div>
                    <p className="night-num tnum">{a.avgOvernight ? fmtDuration(a.avgOvernight) : '—'}</p>
                    <p className="small">average overnight hold</p>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
