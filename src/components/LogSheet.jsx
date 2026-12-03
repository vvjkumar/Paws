import { useEffect, useState } from 'react';
import Sheet from './Sheet.jsx';
import { EVENT_META, EventIcon } from './events.jsx';
import { IconDrop, IconPoop, IconX, IconCheck, IconTrash, IconChevronLeft, IconCalendar, IconClock } from './Icons.jsx';
import { fmtTime, startOfDay, addDays, MIN } from '../lib/time.js';

const OFFSETS = [
  { label: 'Now', min: 0 },
  { label: '15m ago', min: 15 },
  { label: '30m ago', min: 30 },
  { label: '1h ago', min: 60 },
];

const pad = (n) => String(n).padStart(2, '0');
const dateValue = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeValue = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** "Today", "Yesterday", or a short date like "Mon, Dec 1" that fits half the row. */
function dayLabel(t) {
  const d = startOfDay(t), today = startOfDay(Date.now());
  if (d === today) return 'Today';
  if (d === addDays(today, -1)) return 'Yesterday';
  const sameYear = new Date(t).getFullYear() === new Date().getFullYear();
  return new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
/** Combine a YYYY-MM-DD and an HH:MM (local time) into a timestamp. */
function combine(date, time) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const t = new Date(y, mo - 1, d, h, mi).getTime();
  return Number.isFinite(t) ? t : null;
}

/** A tappable half of the date/time row: shows a friendly label, opens the native picker. */
function PickerField({ type, value, max, label, Icon, onChange }) {
  return (
    <label className="when-field">
      <Icon size={17} sw={2} />
      <span className="tnum">{label}</span>
      <input type={type} value={value} max={max} required aria-label={type === 'date' ? 'Date' : 'Time'}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* not supported */ } }} />
    </label>
  );
}
const MEAL_PRESETS = ['Breakfast', 'Lunch', 'Dinner', 'Treat'];

function ToggleCard({ on, onClick, Icon, label, sub, tone }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`toggle-card tone-${tone} ${on ? 'on' : ''}`}>
      <span className="tc-check">{on && <IconCheck size={14} sw={2.8} />}</span>
      <span className="tc-icon"><Icon size={30} sw={1.6} /></span>
      <span className="tc-label">{label}</span>
      <span className="tc-sub">{sub}</span>
    </button>
  );
}

function Form({ type, initial, onSave, onDelete, onBack, busy }) {
  const meta = EVENT_META[type];
  const [pee, setPee] = useState(initial?.pee ?? true);
  const [poop, setPoop] = useState(initial?.poop ?? false);
  const [note, setNote] = useState(initial?.note ?? '');
  // offset (minutes before now) for the quick chips, or null once a date/time is picked
  const [offset, setOffset] = useState(initial ? null : 0);
  const [custom, setCustom] = useState(initial?.occurredAt ?? Date.now());
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hasPP = type === 'potty' || type === 'accident';

  const when = offset === null ? custom : Date.now() - offset * MIN;
  const pick = (t) => { if (t) { setCustom(t); setOffset(null); setError(''); } };

  const submit = (ev) => {
    ev.preventDefault();
    if (hasPP && !pee && !poop) return setError('Choose pee, poop, or both.');
    if (!when) return setError('Pick a valid time.');
    if (when > Date.now() + 5 * MIN) return setError('That time is in the future.');
    setError('');
    onSave({ type, occurredAt: when, pee: hasPP && pee, poop: hasPP && poop, note: note.trim() });
  };

  const cta = initial ? 'Save changes' : {
    potty: pee && poop ? 'Log pee + poop' : 'Log potty break',
    meal: 'Log meal', accident: 'Log accident', water_away: 'Water is up for the night', water_back: 'Water is back down',
  }[type];

  return (
    <form onSubmit={submit}>
      <div className="sheet-head">
        {onBack ? <button type="button" className="icon-btn" onClick={onBack} aria-label="Back"><IconChevronLeft size={20} /></button> : <span style={{ width: 44 }} />}
        <div className="row" style={{ gap: 10 }}>
          <EventIcon type={type} size={34} />
          <h2 className="h3">{initial ? `Edit ${meta.label.toLowerCase()}` : meta.label}</h2>
        </div>
        <span style={{ width: 44 }} />
      </div>

      {hasPP && (
        <>
          <p className="eyebrow" style={{ margin: '4px 4px 10px' }}>{type === 'accident' ? 'What happened' : 'Pee, poop, or both'}</p>
          <div className="toggle-grid">
            <ToggleCard on={pee} onClick={() => setPee(!pee)} Icon={IconDrop} label="Pee" sub={pee ? 'Selected' : 'Tap to add'} tone="pee" />
            <ToggleCard on={poop} onClick={() => setPoop(!poop)} Icon={IconPoop} label="Poop" sub={poop ? 'Selected' : 'Tap to add'} tone="poop" />
          </div>
          {pee && poop && type === 'potty' && <p className="small both-note">Both in one break. Nice and efficient.</p>}
        </>
      )}

      {(type === 'water_away' || type === 'water_back') && (
        <div className="water-hero">
          <EventIcon type={type} size={64} />
          <p className="body" style={{ marginTop: 12 }}>
            {type === 'water_away'
              ? 'Picking up water a couple of hours before bed helps your pup make it through the night.'
              : 'Bowl back down. A fresh start to the day.'}
          </p>
        </div>
      )}

      {type === 'meal' && (
        <>
          <p className="eyebrow" style={{ margin: '4px 4px 10px' }}>Which meal</p>
          <div className="chips" style={{ marginBottom: 6 }}>
            {MEAL_PRESETS.map((m) => (
              <button type="button" key={m} className="chip" aria-pressed={note === m} onClick={() => setNote(note === m ? '' : m)}>{m}</button>
            ))}
          </div>
        </>
      )}

      <p className="eyebrow" style={{ margin: '22px 4px 10px' }}>When</p>
      <div className="when-row">
        <PickerField type="date" value={dateValue(when)} max={dateValue(Date.now())} Icon={IconCalendar}
          label={dayLabel(when)} onChange={(v) => pick(combine(v, timeValue(when)))} />
        <PickerField type="time" value={timeValue(when)} Icon={IconClock}
          label={fmtTime(when)} onChange={(v) => pick(combine(dateValue(when), v))} />
      </div>
      {!initial && (
        <div className="chips" style={{ marginTop: 10 }}>
          {OFFSETS.map((o) => (
            <button type="button" key={o.min} className="chip" aria-pressed={offset === o.min} onClick={() => { setOffset(o.min); setError(''); }}>{o.label}</button>
          ))}
        </div>
      )}

      {type !== 'water_back' && (
        <>
          <p className="eyebrow" style={{ margin: '22px 4px 10px' }}>Note</p>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={{ potty: 'Backyard, on a walk…', accident: 'Where did it happen?', meal: 'Amount, food, treats…', water_away: 'Optional' }[type]}
            maxLength={500} />
        </>
      )}

      {error && <div className="form-error" style={{ marginTop: 16 }}>{error}</div>}

      <button className="btn btn-primary btn-block" style={{ marginTop: 24 }} disabled={busy}>
        {busy ? <span className="spinner" /> : cta}
      </button>
      {onDelete && (
        confirmDelete
          ? <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-soft" style={{ flex: 1 }} onClick={() => setConfirmDelete(false)}>Keep</button>
              <button type="button" className="btn btn-danger" style={{ flex: 1 }} onClick={onDelete} disabled={busy}><IconTrash size={18} />Delete</button>
            </div>
          : <button type="button" className="btn btn-block" style={{ marginTop: 8, color: 'var(--rose)' }} onClick={() => setConfirmDelete(true)}>
              <IconTrash size={18} />Delete entry
            </button>
      )}
    </form>
  );
}

const CHOICES = ['potty', 'accident', 'meal', 'water_away', 'water_back'];

/**
 * mode: { kind: 'choose' } | { kind: 'new', type } | { kind: 'edit', event }
 */
export default function LogSheet({ mode, onClose, onCreate, onUpdate, onDelete, waterAway, dogName }) {
  const [state, setState] = useState(mode);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (mode) { setState(mode); setErr(''); } }, [mode]);

  const run = async (fn) => {
    setBusy(true); setErr('');
    try { await fn(); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const view = state;
  return (
    <Sheet open={!!mode} onClose={onClose} label="Log an event">
      {view?.kind === 'choose' && (
        <div>
          <div className="sheet-head">
            <span style={{ width: 44 }} />
            <h2 className="h3">What happened?</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
          </div>
          <div className="choose-grid">
            {CHOICES.filter((t) => (t === 'water_away' ? !waterAway : t === 'water_back' ? waterAway : true)).map((t, i) => {
              const m = EVENT_META[t];
              return (
                <button key={t} className={`choose-tile fade-up delay-${i + 1} ${t === 'potty' ? 'hero' : ''}`} onClick={() => setState({ kind: 'new', type: t })}>
                  <EventIcon type={t} size={t === 'potty' ? 56 : 46} />
                  <span>
                    <span className="h3" style={{ display: 'block' }}>{t === 'potty' ? `${dogName || 'Pup'} went potty` : m.label}</span>
                    <span className="small">{m.blurb}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {view?.kind === 'new' && (
        <>
          <Form key={view.type} type={view.type} busy={busy}
            onBack={mode?.kind === 'choose' ? () => setState({ kind: 'choose' }) : null}
            onSave={(ev) => run(() => onCreate(ev))} />
          {err && <div className="form-error" style={{ marginTop: 12 }}>{err}</div>}
        </>
      )}
      {view?.kind === 'edit' && (
        <>
          <Form key={view.event.id} type={view.event.type} initial={view.event} busy={busy}
            onSave={(ev) => run(() => onUpdate(view.event.id, ev))}
            onDelete={() => run(() => onDelete(view.event.id))} />
          {err && <div className="form-error" style={{ marginTop: 12 }}>{err}</div>}
        </>
      )}
    </Sheet>
  );
}
