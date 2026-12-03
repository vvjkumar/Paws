import { EventIcon, PeePoopBadges, eventTitle } from './events.jsx';
import { fmtTimeParts, fmtDuration } from '../lib/time.js';
import { IconClock } from './Icons.jsx';

/**
 * Vertical timeline (newest first). `holdBefore` maps potty event id → ms since
 * the previous potty break, so each break shows how long he held it.
 */
export default function Timeline({ events, onEdit, holdBefore = {}, goalHold, people }) {
  const showBy = people && people.size > 1;
  return (
    <ol className="timeline">
      {events.map((e, i) => {
        const { time, ampm } = fmtTimeParts(e.occurredAt);
        const hold = holdBefore[e.id];
        const metGoal = hold != null && goalHold && hold >= goalHold;
        return (
          <li key={e.id} className="tl-item fade-up" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
            <button className="tl-btn" onClick={() => onEdit?.(e)}>
              <span className="tl-time tnum"><span>{time}</span><small>{ampm}</small></span>
              <span className="tl-node"><EventIcon type={e.type} size={40} /></span>
              <span className="tl-main">
                <span className="tl-title">{eventTitle(e)}</span>
                <span className="tl-meta">
                  <PeePoopBadges e={e} />
                  {hold != null && (
                    <span className={`badge ${metGoal ? 'badge-good' : ''}`} style={metGoal ? undefined : { background: 'var(--surface-3)', color: 'var(--ink-2)' }}>
                      <IconClock size={11} sw={2.4} />{fmtDuration(hold)} hold
                    </span>
                  )}
                </span>
                {(e.note && !(e.type === 'meal' && eventTitle(e) === e.note)) || (showBy && e.createdBy) ? (
                  <span className="tl-note">
                    {showBy && e.createdBy && people.get(e.createdBy) && <span className="tl-by">{people.get(e.createdBy)}</span>}
                    {e.note && !(e.type === 'meal' && eventTitle(e) === e.note) && <span>{e.note}</span>}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
