import { useMemo } from 'react';
import Scene, { sceneTextColor } from '../components/Scene.jsx';
import Ring from '../components/Ring.jsx';
import Avatar from '../components/Avatar.jsx';
import Timeline from '../components/Timeline.jsx';
import { EventIcon } from '../components/events.jsx';
import { IconArrowRight, IconSparkle, IconWaterOff, IconCheck, IconDrop, IconPoop, IconFlame } from '../components/Icons.jsx';
import { analyze, coachMessage, lastOfType, todaySummary, waterStatus, pottyGaps } from '../lib/stats.js';
import { fmtDuration, fmtTime, greeting, phaseOf, HOUR } from '../lib/time.js';

function Topo() {
  return (
    <svg className="topo" viewBox="0 0 300 200" preserveAspectRatio="none" aria-hidden>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <path key={i} d={`M-10 ${40 + i * 22} C 60 ${10 + i * 22}, 120 ${80 + i * 20}, 200 ${30 + i * 24} S 300 ${60 + i * 18}, 320 ${40 + i * 22}`}
          fill="none" stroke="#F4EFE6" strokeWidth="1" />
      ))}
    </svg>
  );
}

export default function Home({ dog, photoUrl, events, now, people, onLog, onEdit, onTab }) {
  const phase = phaseOf(now);
  const ink = sceneTextColor(phase);
  const goalHold = dog.goalHoldMinutes * 60 * 1000;
  const lastPotty = lastOfType(events, 'potty');
  const elapsed = lastPotty ? now - lastPotty.occurredAt : null;
  const progress = elapsed != null ? elapsed / goalHold : 0;
  const reached = progress >= 1;
  const today = todaySummary(events, now);
  const water = waterStatus(events);
  const week = useMemo(() => analyze(events, dog, 7, now), [events, dog, now]);
  const coach = coachMessage(week, dog);

  const holdBefore = useMemo(() => {
    const m = {};
    const potty = events.filter((e) => e.type === 'potty');
    pottyGaps(events).forEach((g, i) => { if (!g.overnight) m[potty[i + 1].id] = g.ms; });
    return m;
  }, [events]);

  const todayEvents = [...today.events].reverse();
  const date = new Date(now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const quick = [
    { type: 'potty', label: 'Potty' },
    { type: 'meal', label: 'Meal' },
    { type: 'accident', label: 'Accident' },
    water.away ? { type: 'water_back', label: 'Water back' } : { type: 'water_away', label: 'Water up' },
  ];

  return (
    <div className="screen home">
      <Scene phase={phase} height={`calc(318px + var(--safe-top))`} className="home-scene">
        <div className="home-hero" style={{ color: ink }}>
          <div className="row between">
            <span className="eyebrow" style={{ color: ink, opacity: 0.7 }}>{date}</span>
            <button onClick={() => onTab('profile')} aria-label="Profile" style={{ borderRadius: '50%' }}>
              <Avatar src={photoUrl} size={46} name={dog.name} style={{ boxShadow: '0 0 0 2.5px rgba(255,255,255,.85), 0 6px 18px rgba(0,0,0,.15)' }} />
            </button>
          </div>
          <p className="home-greet fade-up">{greeting(now)},</p>
          <h1 className="home-name fade-up delay-1">{dog.name}</h1>
          {water.away && (
            <span className="glass-pill fade-up delay-2"><IconWaterOff size={14} sw={2} /> Water up since {fmtTime(water.since)}</span>
          )}
          {!water.away && week.streak > 1 && (
            <span className="glass-pill fade-up delay-2"><IconFlame size={14} sw={2} /> {week.streak}-day goal streak</span>
          )}
        </div>
      </Scene>

      <div className="pad" style={{ marginTop: -78, position: 'relative' }}>
        <section className="card card-lg hold-card fade-up delay-2">
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div>
              <p className="eyebrow">Holding it</p>
              <p className="small" style={{ marginTop: 4 }}>Goal: {dog.goalHoldMinutes / 60} hours</p>
            </div>
            {reached && <span className="badge badge-good" style={{ height: 26 }}><IconCheck size={12} sw={3} />Goal reached</span>}
          </div>
          <div style={{ display: 'grid', placeItems: 'center', margin: '8px 0 4px' }}>
            <Ring value={progress} size={208} stroke={13} ticks={dog.goalHoldMinutes / 60} color={reached ? 'var(--gold)' : 'var(--primary)'}>
              {lastPotty ? (
                <div>
                  <div className="ring-time tnum">{fmtDuration(elapsed)}</div>
                  <div className="small" style={{ marginTop: 2 }}>since last break</div>
                </div>
              ) : (
                <div style={{ padding: '0 30px' }}>
                  <div className="h3">No breaks yet</div>
                  <div className="small" style={{ marginTop: 4 }}>Log the first one to start the clock</div>
                </div>
              )}
            </Ring>
          </div>
          {lastPotty && (
            <p className="hold-caption">
              {reached
                ? <>Great hold. Time for a break whenever {dog.name} is ready.</>
                : <><strong className="tnum">{fmtDuration(goalHold - elapsed)}</strong> to go · last out at {fmtTime(lastPotty.occurredAt)}</>}
            </p>
          )}
          <button className="btn btn-primary btn-block" style={{ marginTop: 16 }} onClick={() => onLog('potty')}>
            {dog.name} just went potty
          </button>
        </section>

        <section className="today-tiles fade-up delay-3">
          <div className="card tile">
            <p className="eyebrow">Breaks</p>
            <p className="tile-num tnum">{today.breaks}<span>/{dog.goalBreaks}</span></p>
            <div className="dots">
              {Array.from({ length: Math.max(dog.goalBreaks, today.breaks) }, (_, i) => (
                <span key={i} className={i < today.breaks ? (i >= dog.goalBreaks ? 'over' : 'on') : ''} />
              ))}
            </div>
          </div>
          <div className="card tile">
            <p className="eyebrow">Accidents</p>
            <p className="tile-num tnum" style={{ color: today.accidents ? 'var(--rose)' : undefined }}>{today.accidents}</p>
            <p className="small tile-sub">{today.accidents ? 'Tomorrow’s a new day' : 'Clean so far'}</p>
          </div>
          <div className="card tile">
            <p className="eyebrow">Pee · Poop</p>
            <p className="tile-num tnum" style={{ fontSize: 24, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="row" style={{ gap: 3 }}><IconDrop size={15} sw={2.2} style={{ color: 'var(--gold)' }} />{today.pees}</span>
              <span className="row" style={{ gap: 3 }}><IconPoop size={15} sw={2} style={{ color: 'var(--brown)' }} />{today.poops}</span>
            </p>
            <p className="small tile-sub">{today.meals} meal{today.meals === 1 ? '' : 's'}</p>
          </div>
        </section>

        <section className="section fade-up delay-4">
          <div className="section-head"><p className="eyebrow">Quick log</p></div>
          <div className="quick-grid">
            {quick.map((q) => (
              <button key={q.type} className="quick card" onClick={() => onLog(q.type)}>
                <EventIcon type={q.type} size={42} />
                <span>{q.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="section fade-up delay-5">
          <div className="card-feature">
            <Topo />
            <div style={{ position: 'relative' }}>
              <p className="eyebrow row" style={{ gap: 6 }}><IconSparkle size={14} /> This week’s coach</p>
              <h3 className="h2" style={{ marginTop: 10, color: '#F4EFE6' }}>{coach.title}</h3>
              <p className="body" style={{ marginTop: 8 }}>{coach.body}</p>
              <div className="row" style={{ marginTop: 18, gap: 18 }}>
                <div>
                  <p className="coach-num tnum">{week.avgGap ? `${(week.avgGap / HOUR).toFixed(1)}h` : '—'}</p>
                  <p className="coach-lbl">avg hold</p>
                </div>
                <div className="coach-div" />
                <div>
                  <p className="coach-num tnum">{week.avgBreaks != null ? week.avgBreaks.toFixed(1) : '—'}</p>
                  <p className="coach-lbl">breaks / day</p>
                </div>
                <div className="coach-div" />
                <div>
                  <p className="coach-num tnum">{week.totalAccidents}</p>
                  <p className="coach-lbl">accidents</p>
                </div>
              </div>
              <button className="btn btn-light btn-sm" style={{ marginTop: 20 }} onClick={() => onTab('insights')}>
                See insights <IconArrowRight size={16} />
              </button>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <p className="eyebrow">Today</p>
            <button className="link" onClick={() => onTab('history')}>See all</button>
          </div>
          {todayEvents.length ? (
            <div className="card card-pad" style={{ padding: '8px 14px' }}>
              <Timeline events={todayEvents} onEdit={onEdit} holdBefore={holdBefore} goalHold={goalHold} people={people} />
            </div>
          ) : (
            <div className="empty card">
              <p className="h3">A fresh day</p>
              <p className="small" style={{ marginTop: 4 }}>Tap + to log {dog.name}’s first break.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
