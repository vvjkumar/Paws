// Hand-built SVG charts. Thin marks, rounded data-ends anchored to the
// baseline, recessive grid, tap-to-inspect tooltips (touch first).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fmtDuration, fmtTime, HOUR, monthDay, shortDay } from '../lib/time.js';

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(340);
  useLayoutEffect(() => {
    if (!ref.current) return;
    if (ref.current.clientWidth > 80) setW(ref.current.clientWidth);
    const ro = new ResizeObserver(([e]) => { const v = Math.round(e.contentRect.width); if (v > 80) setW(v); });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function useDismiss(setSel) {
  useEffect(() => {
    const off = () => setSel(null);
    window.addEventListener('scroll', off, { passive: true });
    return () => window.removeEventListener('scroll', off);
  }, [setSel]);
}

const AXIS = { fontSize: 10.5, fontWeight: 600, fill: 'var(--c-axis)', fontFamily: 'inherit' };

function xLabel(d, i, n) {
  if (n <= 7) return d.isToday ? 'Today' : shortDay(d.start);
  const every = n <= 14 ? 3 : 7;
  if (d.isToday) return 'Today';
  return (n - 1 - i) % every === 0 ? monthDay(d.start) : '';
}

function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x} ${y + h} V${y + rr} Q${x} ${y} ${x + rr} ${y} H${x + w - rr} Q${x + w} ${y} ${x + w} ${y + rr} V${y + h} Z`;
}

function Tooltip({ x, width, children }) {
  const left = Math.max(8, Math.min(width - 8, x));
  return (
    <div className="chart-tip" style={{ left, transform: `translateX(${left < 90 ? '-12%' : left > width - 90 ? '-88%' : '-50%'})` }}>
      {children}
    </div>
  );
}

export function Legend({ items }) {
  return (
    <div className="legend">
      {items.map((it) => (
        <span key={it.label} className="legend-item">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            {it.shape === 'diamond' ? <path d="M6 1 11 6 6 11 1 6Z" fill={it.color} />
              : it.shape === 'line' ? <path d="M1 6h10" stroke={it.color} strokeWidth="2" strokeDasharray={it.dash ? '3 2' : undefined} strokeLinecap="round" />
              : it.shape === 'square' ? <rect x="2" y="2" width="8" height="8" rx="2" fill={it.color} />
              : <circle cx="6" cy="6" r="4.5" fill={it.color} />}
          </svg>
          {it.label}
        </span>
      ))}
    </div>
  );
}

/** Potty breaks per day, with a dashed goal line and accident diamonds. */
export function BreaksChart({ data, goal }) {
  const [ref, width] = useWidth();
  const [sel, setSel] = useState(null);
  useDismiss(setSel);
  const H = 196, padL = 24, padR = 8, padT = 22, padB = 26;
  const n = data.length;
  const maxV = Math.max(goal + 2, ...data.map((d) => d.breaks + (d.accidents ? 1 : 0)));
  const yMax = Math.ceil(maxV / 2) * 2;
  const iw = width - padL - padR, ih = H - padT - padB;
  const band = iw / n;
  const bw = Math.max(4, Math.min(22, band * 0.58));
  const y = (v) => padT + ih - (v / yMax) * ih;
  const ticks = Array.from({ length: yMax / 2 + 1 }, (_, i) => i * 2);

  const pick = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    const i = Math.floor((clientX - r.left - padL) / band);
    setSel(i >= 0 && i < n ? (sel === i ? null : i) : null);
  };

  return (
    <div ref={ref} className="chart" onClick={(e) => pick(e.clientX)} role="img"
      aria-label={`Potty breaks per day. Goal ${goal}. ${data.filter((d) => d.hasData).map((d) => `${monthDay(d.start)}: ${d.breaks}`).join(', ')}`}>
      <svg width={width} height={H}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="var(--c-grid)" />
            <text x={padL - 8} y={y(t) + 3.5} textAnchor="end" {...AXIS}>{t}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = padL + band * i + band / 2;
          const h = (d.breaks / yMax) * ih;
          const dim = sel !== null && sel !== i;
          return (
            <g key={d.start} style={{ opacity: dim ? 0.35 : 1, transition: 'opacity .2s' }}>
              {d.hasData && d.breaks > 0 && (
                <path d={barPath(cx - bw / 2, y(d.breaks), bw, h)} fill="var(--c-potty)"
                  opacity={d.isToday ? 0.55 : 1} className="grow" style={{ animationDelay: `${i * 18}ms` }} />
              )}
              {!d.hasData && <circle cx={cx} cy={y(0) - 3} r="1.6" fill="var(--faint)" />}
              {d.accidents > 0 && (
                <g transform={`translate(${cx} ${y(d.breaks) - 10})`}>
                  <path d="M0 -5.5 5.5 0 0 5.5 -5.5 0Z" fill="var(--c-accident)" stroke="var(--surface)" strokeWidth="2" />
                  {d.accidents > 1 && n <= 14 && <text x="8" y="3.5" {...AXIS} fill="var(--ink-2)">{d.accidents}</text>}
                </g>
              )}
              <text x={cx} y={H - 8} textAnchor="middle" {...AXIS} fill={d.isToday ? 'var(--ink)' : AXIS.fill}>{xLabel(d, i, n)}</text>
            </g>
          );
        })}
        <line x1={padL} x2={width - padR} y1={y(goal)} y2={y(goal)} stroke="var(--gold)" strokeWidth="1.5" strokeDasharray="4 4" />
        <text x={padL + 4} y={y(goal) - 6} {...AXIS} fill="var(--ink-2)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke">Goal {goal}</text>
      </svg>
      {sel !== null && data[sel] && (
        <Tooltip x={padL + band * sel + band / 2} width={width}>
          <strong>{data[sel].isToday ? 'Today' : monthDay(data[sel].start)}</strong>
          {data[sel].hasData ? (
            <>
              <span>{data[sel].breaks} break{data[sel].breaks === 1 ? '' : 's'}</span>
              <span>{data[sel].accidents} accident{data[sel].accidents === 1 ? '' : 's'}</span>
            </>
          ) : <span>No entries</span>}
        </Tooltip>
      )}
    </div>
  );
}

/** Average daytime hold per day (line) against the hold goal. */
export function HoldChart({ data, goalMs }) {
  const [ref, width] = useWidth();
  const [sel, setSel] = useState(null);
  useDismiss(setSel);
  const H = 196, padL = 30, padR = 10, padT = 22, padB = 26;
  const n = data.length;
  const goalH = goalMs / HOUR;
  const maxH = Math.max(goalH + 1, ...data.map((d) => (d.longestGap ?? 0) / HOUR));
  const yMax = Math.ceil(maxH / 2) * 2;
  const iw = width - padL - padR, ih = H - padT - padB;
  const band = iw / n;
  const x = (i) => padL + band * i + band / 2;
  const y = (h) => padT + ih - (h / yMax) * ih;
  const pts = data.map((d, i) => (d.avgGap != null ? [x(i), y(d.avgGap / HOUR), i] : null)).filter(Boolean);
  const line = pts.map((p, k) => `${k ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');
  const area = pts.length > 1 ? `${line} L${pts[pts.length - 1][0]} ${y(0)} L${pts[0][0]} ${y(0)} Z` : '';
  const ticks = Array.from({ length: yMax / 2 + 1 }, (_, i) => i * 2);

  const pick = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    const i = Math.round((clientX - r.left - padL - band / 2) / band);
    setSel(i >= 0 && i < n ? (sel === i ? null : i) : null);
  };

  return (
    <div ref={ref} className="chart" onClick={(e) => pick(e.clientX)} role="img"
      aria-label={`Average time between potty breaks per day, goal ${goalH} hours.`}>
      <svg width={width} height={H}>
        <defs>
          <linearGradient id="holdArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--c-potty)', stopOpacity: 0.18 }} />
            <stop offset="1" style={{ stopColor: 'var(--c-potty)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="var(--c-grid)" />
            <text x={padL - 8} y={y(t) + 3.5} textAnchor="end" {...AXIS}>{t}h</text>
          </g>
        ))}
        {area && <path d={area} fill="url(#holdArea)" />}
        {/* longest hold per day: faint range tick */}
        {data.map((d, i) => d.longestGap != null && d.avgGap != null && (
          <line key={`r${i}`} x1={x(i)} x2={x(i)} y1={y(d.avgGap / HOUR)} y2={y(d.longestGap / HOUR)} stroke="var(--c-potty)" strokeOpacity=".28" strokeWidth="2" strokeLinecap="round" />
        ))}
        {line && <path d={line} fill="none" stroke="var(--c-potty)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="draw" />}
        <line x1={padL} x2={width - padR} y1={y(goalH)} y2={y(goalH)} stroke="var(--gold)" strokeWidth="1.5" strokeDasharray="4 4" />
        <text x={padL + 4} y={y(goalH) - 6} {...AXIS} fill="var(--ink-2)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke">Goal {goalH}h</text>
        {sel !== null && <line x1={x(sel)} x2={x(sel)} y1={padT} y2={y(0)} stroke="var(--line-strong)" />}
        {pts.map(([px, py, i]) => (
          <circle key={i} cx={px} cy={py} r={sel === i ? 6 : n > 14 ? 3 : 4.5} fill="var(--c-potty)" stroke="var(--surface)" strokeWidth="2" />
        ))}
        {data.map((d, i) => (
          <text key={d.start} x={x(i)} y={H - 8} textAnchor="middle" {...AXIS} fill={d.isToday ? 'var(--ink)' : AXIS.fill}>{xLabel(d, i, n)}</text>
        ))}
      </svg>
      {sel !== null && data[sel] && (
        <Tooltip x={x(sel)} width={width}>
          <strong>{data[sel].isToday ? 'Today' : monthDay(data[sel].start)}</strong>
          {data[sel].avgGap != null ? (
            <>
              <span>Avg {fmtDuration(data[sel].avgGap)}</span>
              <span>Longest {fmtDuration(data[sel].longestGap)}</span>
            </>
          ) : <span>Not enough breaks</span>}
        </Tooltip>
      )}
    </div>
  );
}

/** Each row is a day; marks show when breaks, accidents and meals happened. */
export function RhythmChart({ data }) {
  const [ref, width] = useWidth();
  const [sel, setSel] = useState(null);
  useDismiss(setSel);
  const n = data.length;
  const rowH = n <= 7 ? 26 : n <= 14 ? 17 : 10;
  const padL = n <= 14 ? 34 : 40, padR = 8, padT = 6, padB = 24;
  const H = padT + rowH * n + padB;
  const iw = width - padL - padR;
  const x = (t) => {
    const d = new Date(t);
    return padL + ((d.getHours() * 60 + d.getMinutes()) / 1440) * iw;
  };
  const r = n <= 7 ? 4.5 : n <= 14 ? 3.6 : 2.6;
  const hours = [0, 6, 12, 18, 24];
  const hl = (h) => (h === 0 || h === 24 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`);

  const pick = (clientY) => {
    const rect = ref.current.getBoundingClientRect();
    const i = Math.floor((clientY - rect.top - padT) / rowH);
    setSel(i >= 0 && i < n ? (sel === i ? null : i) : null);
  };
  const selDay = sel !== null ? data[sel] : null;

  return (
    <div ref={ref} className="chart" onClick={(e) => pick(e.clientY)} role="img" aria-label="Daily rhythm: when potty breaks, accidents and meals happened each day.">
      <svg width={width} height={H}>
        {[6, 12, 18].map((h) => (
          <line key={h} x1={padL + (h / 24) * iw} x2={padL + (h / 24) * iw} y1={padT} y2={padT + rowH * n} stroke="var(--c-grid)" />
        ))}
        <rect x={padL} y={padT} width={(6 / 24) * iw} height={rowH * n} fill="var(--surface-3)" opacity=".45" rx="4" />
        <rect x={padL + (21 / 24) * iw} y={padT} width={(3 / 24) * iw} height={rowH * n} fill="var(--surface-3)" opacity=".45" rx="4" />
        {data.map((d, i) => {
          const cy = padT + rowH * i + rowH / 2;
          const dim = sel !== null && sel !== i;
          return (
            <g key={d.start} style={{ opacity: dim ? 0.3 : 1, transition: 'opacity .2s' }}>
              {(n <= 14 || i % 7 === (n - 1) % 7) && (
                <text x={0} y={cy + 3.5} {...AXIS} fill={d.isToday ? 'var(--ink)' : AXIS.fill}>
                  {d.isToday ? 'Today' : n <= 7 ? new Date(d.start).toLocaleDateString([], { weekday: 'short' }) : monthDay(d.start)}
                </text>
              )}
              <line x1={padL} x2={width - padR} y1={cy} y2={cy} stroke="var(--c-grid)" strokeDasharray="1 3" />
              {d.events.filter((e) => e.type === 'meal').map((e) => (
                <rect key={e.id} x={x(e.occurredAt) - r * 0.8} y={cy - r * 0.8} width={r * 1.6} height={r * 1.6} rx="1.5" fill="var(--c-meal)" stroke="var(--surface)" strokeWidth="1.5" />
              ))}
              {d.events.filter((e) => e.type === 'potty').map((e) => (
                <circle key={e.id} cx={x(e.occurredAt)} cy={cy} r={r} fill="var(--c-potty)" stroke="var(--surface)" strokeWidth="1.5" />
              ))}
              {d.events.filter((e) => e.type === 'accident').map((e) => (
                <path key={e.id} transform={`translate(${x(e.occurredAt)} ${cy})`} d={`M0 ${-r * 1.25} ${r * 1.25} 0 0 ${r * 1.25} ${-r * 1.25} 0Z`} fill="var(--c-accident)" stroke="var(--surface)" strokeWidth="1.5" />
              ))}
            </g>
          );
        })}
        {hours.map((h) => (
          <text key={h} x={padL + (h / 24) * iw} y={H - 6} textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'} {...AXIS}>{hl(h)}</text>
        ))}
      </svg>
      {selDay && (
        <div className="rhythm-detail">
          <strong>{selDay.isToday ? 'Today' : monthDay(selDay.start)}</strong>
          {selDay.events.filter((e) => e.type === 'potty' || e.type === 'accident').length
            ? selDay.events.filter((e) => e.type === 'potty' || e.type === 'accident').map((e) => (
                <span key={e.id} className={e.type === 'accident' ? 'acc' : ''}>{fmtTime(e.occurredAt)}{e.type === 'accident' ? ' (accident)' : ''}</span>
              ))
            : <span>No breaks logged</span>}
        </div>
      )}
    </div>
  );
}

/** Small labelled proportion bars (single hue, direct labels). */
export function ProportionRows({ rows, total }) {
  return (
    <div className="prop-rows">
      {rows.map((r) => {
        const pct = total ? Math.round((r.value / total) * 100) : 0;
        return (
          <div key={r.label} className="prop-row">
            <div className="row between" style={{ marginBottom: 6 }}>
              <span className="row" style={{ gap: 8, fontSize: 14, fontWeight: 600 }}>{r.icon}{r.label}</span>
              <span className="tnum" style={{ fontSize: 14, fontWeight: 650 }}>{pct}%<span className="muted" style={{ fontWeight: 500 }}> · {r.value}</span></span>
            </div>
            <div className="prop-track"><div className="prop-fill" style={{ width: `${pct}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}
