import { useRef, useState } from 'react';
import Scene from '../components/Scene.jsx';
import Avatar from '../components/Avatar.jsx';
import Sheet from '../components/Sheet.jsx';
import { IconCamera, IconLogout, IconTrash, IconEdit, IconChevronRight, IconTarget, IconCake, IconSparkle, IconShield, IconX, IconPaw } from '../components/Icons.jsx';
import { api, isDemo } from '../api/index.js';
import { prepareSquarePhoto } from '../lib/image.js';
import { phaseOf } from '../lib/time.js';

function age(birthday) {
  if (!birthday) return null;
  const b = new Date(birthday + 'T00:00:00');
  const months = (new Date().getFullYear() - b.getFullYear()) * 12 + new Date().getMonth() - b.getMonth();
  if (months < 1) return 'Under a month';
  if (months < 24) return `${months} month${months === 1 ? '' : 's'}`;
  return `${Math.floor(months / 12)} years`;
}

function Stepper({ value, onChange, min, max, step = 1, format }) {
  return (
    <div className="stepper compact">
      <button type="button" onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min} aria-label="Decrease">–</button>
      <span className="tnum">{format ? format(value) : value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + step))} disabled={value >= max} aria-label="Increase">+</button>
    </div>
  );
}

export default function Profile({ user, dog, photoUrl, onDog, onLogout, onToast, onReload }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState({ name: dog.name, breed: dog.breed || '', birthday: dog.birthday || '' });
  const [err, setErr] = useState('');

  const saveDog = async (patch) => {
    const next = { ...dog, ...patch };
    onDog(next); // optimistic
    try {
      onDog(await api.saveDog(next));
    } catch (e) { onDog(dog); onToast(e.message); }
  };

  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const { blob } = await prepareSquarePhoto(f);
      onDog(await api.uploadPhoto(blob));
      onToast('Photo updated');
    } catch (er) { onToast(er.message); } finally { setBusy(false); }
  };

  const saveDetails = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return setErr('Your pup needs a name.');
    setBusy(true); setErr('');
    try {
      onDog(await api.saveDog({ ...dog, ...form, birthday: form.birthday || null }));
      setEditing(false);
      onToast('Saved');
    } catch (er) { setErr(er.message); } finally { setBusy(false); }
  };

  const details = [dog.breed, age(dog.birthday)].filter(Boolean).join(' · ');

  return (
    <div className="screen profile">
      <Scene phase={phaseOf()} height={`calc(200px + var(--safe-top))`} />
      <div className="pad" style={{ marginTop: -86, position: 'relative', textAlign: 'center' }}>
        <button className="profile-photo" onClick={() => fileRef.current?.click()} aria-label="Change photo" disabled={busy}>
          <Avatar src={photoUrl} size={132} ring name={dog.name} />
          <span className="photo-cam">{busy ? <span className="spinner" style={{ width: 16, height: 16 }} /> : <IconCamera size={18} />}</span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} />
        <h1 className="h1" style={{ marginTop: 16 }}>{dog.name}</h1>
        {details && <p className="body" style={{ marginTop: 4 }}>{details}</p>}
      </div>

      <div className="pad">
        <section className="section">
          <div className="section-head"><p className="eyebrow">Training goals</p></div>
          <div className="card card-lg list-card">
            <div className="list-row">
              <span className="ev-icon ev-potty" style={{ width: 38, height: 38 }}><IconTarget size={18} /></span>
              <span className="list-main">Hold it for</span>
              <Stepper value={dog.goalHoldMinutes / 60} min={1} max={12} step={0.5} format={(v) => `${v}h`}
                onChange={(v) => saveDog({ goalHoldMinutes: Math.round(v * 60) })} />
            </div>
            <hr className="divider" />
            <div className="list-row">
              <span className="ev-icon ev-pee" style={{ width: 38, height: 38 }}><IconPaw size={18} /></span>
              <span className="list-main">Breaks per day</span>
              <Stepper value={dog.goalBreaks} min={1} max={10} onChange={(v) => saveDog({ goalBreaks: v })} />
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-head"><p className="eyebrow">Pup</p></div>
          <div className="card card-lg list-card">
            <button className="list-row" onClick={() => { setForm({ name: dog.name, breed: dog.breed || '', birthday: dog.birthday || '' }); setEditing(true); }}>
              <span className="ev-icon ev-meal" style={{ width: 38, height: 38 }}><IconEdit size={18} /></span>
              <span className="list-main">Name, breed & birthday</span>
              <IconChevronRight size={18} style={{ color: 'var(--faint)' }} />
            </button>
            {dog.hasPhoto && (
              <>
                <hr className="divider" />
                <button className="list-row" onClick={async () => { onDog(await api.removePhoto()); onToast('Photo removed'); }}>
                  <span className="ev-icon ev-water" style={{ width: 38, height: 38 }}><IconCamera size={18} /></span>
                  <span className="list-main">Remove photo</span>
                  <IconChevronRight size={18} style={{ color: 'var(--faint)' }} />
                </button>
              </>
            )}
            {dog.birthday && (
              <>
                <hr className="divider" />
                <div className="list-row">
                  <span className="ev-icon ev-pee" style={{ width: 38, height: 38 }}><IconCake size={18} /></span>
                  <span className="list-main">Birthday</span>
                  <span className="small">{new Date(dog.birthday + 'T00:00:00').toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })}</span>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="section">
          <div className="section-head"><p className="eyebrow">Account</p></div>
          <div className="card card-lg list-card">
            <div className="list-row">
              <span className="ev-icon ev-potty" style={{ width: 38, height: 38 }}><IconShield size={18} /></span>
              <span className="list-main">Signed in as</span>
              <span className="small" style={{ fontWeight: 600, color: 'var(--ink-2)' }}>{user.username}</span>
            </div>
            {isDemo && (
              <>
                <hr className="divider" />
                <button className="list-row" onClick={async () => { await api.loadSample(); await onReload(); onToast('Loaded 3 weeks of sample data'); }}>
                  <span className="ev-icon ev-pee" style={{ width: 38, height: 38 }}><IconSparkle size={18} /></span>
                  <span className="list-main">Load sample data</span>
                  <IconChevronRight size={18} style={{ color: 'var(--faint)' }} />
                </button>
              </>
            )}
            <hr className="divider" />
            <button className="list-row" onClick={onLogout}>
              <span className="ev-icon" style={{ width: 38, height: 38, background: 'var(--surface-3)', color: 'var(--ink-2)' }}><IconLogout size={18} /></span>
              <span className="list-main">Sign out</span>
              <IconChevronRight size={18} style={{ color: 'var(--faint)' }} />
            </button>
            <hr className="divider" />
            <button className="list-row" onClick={() => setConfirmDelete(true)}>
              <span className="ev-icon ev-accident" style={{ width: 38, height: 38 }}><IconTrash size={18} /></span>
              <span className="list-main" style={{ color: 'var(--rose)' }}>Delete account</span>
              <IconChevronRight size={18} style={{ color: 'var(--faint)' }} />
            </button>
          </div>
          <p className="small" style={{ textAlign: 'center', marginTop: 24 }}>Paws · made with care for good dogs</p>
        </section>
      </div>

      <Sheet open={editing} onClose={() => setEditing(false)} label="Edit pup">
        <form onSubmit={saveDetails}>
          <div className="sheet-head">
            <span style={{ width: 44 }} />
            <h2 className="h3">Edit {dog.name}</h2>
            <button type="button" className="icon-btn" onClick={() => setEditing(false)} aria-label="Close"><IconX size={18} /></button>
          </div>
          <div className="stack">
            <label className="field"><span className="field-label">Name</span>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={40} /></label>
            <label className="field"><span className="field-label">Breed</span>
              <input className="input" value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })} maxLength={60} placeholder="Optional" /></label>
            <label className="field"><span className="field-label">Birthday</span>
              <input className="input" type="date" value={form.birthday} onChange={(e) => setForm({ ...form, birthday: e.target.value })} max={new Date().toISOString().slice(0, 10)} /></label>
            {err && <div className="form-error">{err}</div>}
            <button className="btn btn-primary btn-block" disabled={busy} style={{ marginTop: 12 }}>{busy ? <span className="spinner" /> : 'Save'}</button>
          </div>
        </form>
      </Sheet>

      <Sheet open={confirmDelete} onClose={() => setConfirmDelete(false)} label="Delete account">
        <div style={{ textAlign: 'center', padding: '8px 4px 0' }}>
          <span className="ev-icon ev-accident" style={{ margin: '0 auto', width: 56, height: 56 }}><IconTrash size={26} /></span>
          <h2 className="h2" style={{ marginTop: 16 }}>Delete your account?</h2>
          <p className="body" style={{ marginTop: 8 }}>This permanently removes {dog.name}’s profile, photo and every log entry. It can’t be undone.</p>
          <div className="stack" style={{ marginTop: 24 }}>
            <button className="btn btn-danger btn-block" onClick={async () => { await api.deleteAccount(); onLogout(true); }}>Delete everything</button>
            <button className="btn btn-soft btn-block" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
