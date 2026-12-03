import { useMemo, useState } from 'react';
import Timeline from '../components/Timeline.jsx';
import { pottyGaps } from '../lib/stats.js';
import { relDay, startOfDay } from '../lib/time.js';
import { IconList } from '../components/Icons.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'potty', label: 'Potty' },
  { id: 'accident', label: 'Accidents' },
  { id: 'meal', label: 'Meals' },
  { id: 'water', label: 'Water' },
];

export default function History({ dog, events, people, onEdit }) {
  const [filter, setFilter] = useState('all');
  const [limitDays, setLimitDays] = useState(14);
  const goalHold = dog.goalHoldMinutes * 60 * 1000;

  const holdBefore = useMemo(() => {
    const m = {};
    const potty = events.filter((e) => e.type === 'potty');
    pottyGaps(events).forEach((g, i) => { if (!g.overnight) m[potty[i + 1].id] = g.ms; });
    return m;
  }, [events]);

  const groups = useMemo(() => {
    const match = (e) => filter === 'all' || e.type === filter || (filter === 'water' && e.type.startsWith('water'));
    const map = new Map();
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      const k = startOfDay(e.occurredAt);
      if (!map.has(k)) map.set(k, { day: k, all: [], shown: [] });
      const g = map.get(k);
      g.all.push(e);
      if (match(e)) g.shown.push(e);
    }
    return [...map.values()].filter((g) => g.shown.length);
  }, [events, filter]);

  const visible = groups.slice(0, limitDays);

  return (
    <div className="screen">
      <header className="page-header">
        <p className="eyebrow">{dog.name}’s log</p>
        <h1 className="h1">History</h1>
      </header>
      <div className="pad" style={{ marginTop: 14 }}>
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>

        {visible.length === 0 && (
          <div className="empty card" style={{ marginTop: 24 }}>
            <span className="ev-icon ev-potty" style={{ margin: '0 auto 12px' }}><IconList size={22} /></span>
            <p className="h3">Nothing here yet</p>
            <p className="small" style={{ marginTop: 4 }}>Entries you log will appear here, grouped by day.</p>
          </div>
        )}

        {visible.map((g) => {
          const breaks = g.all.filter((e) => e.type === 'potty').length;
          const acc = g.all.filter((e) => e.type === 'accident').length;
          const met = breaks > 0 && breaks <= dog.goalBreaks && acc === 0;
          return (
            <section key={g.day} className="section" style={{ marginTop: 24 }}>
              <div className="day-head">
                <h2 className="h3">{relDay(g.day)}</h2>
                <span className="day-sum">
                  {breaks} break{breaks === 1 ? '' : 's'}
                  {acc > 0 && <span style={{ color: 'var(--rose)' }}> · {acc} accident{acc === 1 ? '' : 's'}</span>}
                  {met && startOfDay(Date.now()) !== g.day && <span className="badge badge-good" style={{ marginLeft: 8 }}>Goal</span>}
                </span>
              </div>
              <div className="card" style={{ padding: '8px 14px' }}>
                <Timeline events={g.shown} onEdit={onEdit} holdBefore={holdBefore} goalHold={goalHold} people={people} />
              </div>
            </section>
          );
        })}

        {groups.length > limitDays && (
          <button className="btn btn-ghost btn-block" style={{ marginTop: 24 }} onClick={() => setLimitDays(limitDays + 14)}>Show earlier days</button>
        )}
      </div>
    </div>
  );
}
