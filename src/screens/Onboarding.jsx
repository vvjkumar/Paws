import { useRef, useState } from 'react';
import Scene from '../components/Scene.jsx';
import { IconCamera, IconChevronLeft, IconPaw, IconArrowRight, IconMoon, IconCheck } from '../components/Icons.jsx';
import { api } from '../api/index.js';
import { prepareSquarePhoto } from '../lib/image.js';
import { JoinSheet } from '../components/PackSheets.jsx';
import { IconUsers } from '../components/Icons.jsx';
import { phaseOf } from '../lib/time.js';

const STEPS = ['name', 'photo', 'about', 'goals'];

function Stepper({ value, onChange, min, max, step = 1, format }) {
  return (
    <div className="stepper">
      <button type="button" onClick={() => onChange(Math.max(min, value - step))} disabled={value <= min} aria-label="Decrease">–</button>
      <span className="tnum">{format ? format(value) : value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + step))} disabled={value >= max} aria-label="Increase">+</button>
    </div>
  );
}

export default function Onboarding({ onDone, onJoined, onLogout, existing }) {
  const [joining, setJoining] = useState(false);
  const [step, setStep] = useState(0);
  const [name, setName] = useState(existing?.name || '');
  const [breed, setBreed] = useState(existing?.breed || '');
  const [birthday, setBirthday] = useState(existing?.birthday || '');
  const [goalHold, setGoalHold] = useState((existing?.goalHoldMinutes || 360) / 60);
  const [goalBreaks, setGoalBreaks] = useState(existing?.goalBreaks || 3);
  const [photo, setPhoto] = useState(null); // { blob, previewUrl }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);
  const id = STEPS[step];
  const pup = name.trim() || 'your pup';

  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    try { setPhoto(await prepareSquarePhoto(f)); } catch (err) { setError(err.message); }
  };

  const next = async () => {
    setError('');
    if (id === 'name' && !name.trim()) return setError('What should we call your pup?');
    if (step < STEPS.length - 1) return setStep(step + 1);
    setBusy(true);
    try {
      let dog = await api.saveDog({ name, breed, birthday: birthday || null, goalBreaks, goalHoldMinutes: Math.round(goalHold * 60) });
      if (photo) dog = await api.uploadPhoto(photo.blob);
      onDone(dog);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <Scene phase={phaseOf()} height={170} className="ob-scene" />
      <div className="ob-top">
        {step > 0 ? <button className="icon-btn glass" onClick={() => setStep(step - 1)} aria-label="Back"><IconChevronLeft size={20} /></button> : <span style={{ width: 44 }} />}
        <div className="ob-progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((_, i) => <span key={i} className={i <= step ? 'on' : ''} />)}
        </div>
        <span style={{ width: 44 }} />
      </div>

      <div className="ob-body" key={id}>
        {id === 'name' && (
          <div className="fade-up">
            <p className="eyebrow" style={{ color: 'var(--gold)' }}>Meet your pup</p>
            <h1 className="h1" style={{ marginTop: 10 }}>What’s your<br />dog’s name?</h1>
            <input className="input input-xl" style={{ marginTop: 32 }} value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Milo" maxLength={40} autoFocus autoCapitalize="words" enterKeyHint="next"
              onKeyDown={(e) => e.key === 'Enter' && next()} />
            <button type="button" className="join-instead card" onClick={() => setJoining(true)}>
              <span className="ev-icon ev-water" style={{ width: 40, height: 40 }}><IconUsers size={20} /></span>
              <span style={{ flex: 1, textAlign: 'left' }}>
                <span className="h3" style={{ display: 'block', fontSize: 15 }}>Already have a pack?</span>
                <span className="small">Join a family member’s dog with an invite code</span>
              </span>
              <IconArrowRight size={18} style={{ color: 'var(--muted)' }} />
            </button>
          </div>
        )}

        {id === 'photo' && (
          <div className="fade-up" style={{ textAlign: 'center' }}>
            <p className="eyebrow" style={{ color: 'var(--gold)' }}>Picture perfect</p>
            <h1 className="h1" style={{ marginTop: 10 }}>Show us that face</h1>
            <p className="body" style={{ marginTop: 10 }}>{pup}’s photo greets you every time you open Paws.</p>
            <button type="button" className={`photo-drop ${photo ? 'has' : ''}`} onClick={() => fileRef.current?.click()} aria-label="Choose a photo">
              {photo ? <img src={photo.previewUrl} alt={`${pup}`} /> : (
                <span className="photo-empty">
                  <IconPaw size={46} />
                </span>
              )}
              <span className="photo-cam"><IconCamera size={20} /></span>
            </button>
            <input ref={fileRef} type="file" accept="image/*" onChange={pick} hidden />
            <button type="button" className="btn btn-soft btn-sm" onClick={() => fileRef.current?.click()} style={{ marginTop: 22 }}>
              {photo ? 'Choose a different photo' : 'Choose from library'}
            </button>
          </div>
        )}

        {id === 'about' && (
          <div className="fade-up">
            <p className="eyebrow" style={{ color: 'var(--gold)' }}>A little more</p>
            <h1 className="h1" style={{ marginTop: 10 }}>Tell us about {pup}</h1>
            <p className="body" style={{ marginTop: 10 }}>Optional, but it makes Paws feel like home.</p>
            <div className="stack" style={{ marginTop: 26 }}>
              <label className="field">
                <span className="field-label">Breed</span>
                <input className="input" value={breed} onChange={(e) => setBreed(e.target.value)} placeholder="Golden Retriever" maxLength={60} autoCapitalize="words" />
              </label>
              <label className="field">
                <span className="field-label">Birthday</span>
                <input className="input" type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
              </label>
            </div>
          </div>
        )}

        {id === 'goals' && (
          <div className="fade-up">
            <p className="eyebrow" style={{ color: 'var(--gold)' }}>The goal</p>
            <h1 className="h1" style={{ marginTop: 10 }}>Where are we<br />headed?</h1>
            <p className="body" style={{ marginTop: 10 }}>Paws tracks progress toward these every day. You can change them later.</p>
            <div className="goal-card card card-lg" style={{ marginTop: 24 }}>
              <div className="row">
                <span className="ev-icon ev-potty"><IconPaw size={22} /></span>
                <div style={{ flex: 1 }}>
                  <p className="h3">Hold it for</p>
                  <p className="small">Time between potty breaks</p>
                </div>
              </div>
              <Stepper value={goalHold} onChange={setGoalHold} min={1} max={12} step={0.5} format={(v) => `${v} hours`} />
            </div>
            <div className="goal-card card card-lg" style={{ marginTop: 12 }}>
              <div className="row">
                <span className="ev-icon ev-pee"><IconMoon size={22} /></span>
                <div style={{ flex: 1 }}>
                  <p className="h3">Potty breaks a day</p>
                  <p className="small">Fewer breaks, longer holds</p>
                </div>
              </div>
              <Stepper value={goalBreaks} onChange={setGoalBreaks} min={1} max={10} format={(v) => `${v} breaks`} />
            </div>
            <p className="small" style={{ marginTop: 14, lineHeight: 1.5 }}>
              Rule of thumb: puppies can hold it about one hour per month of age. Build up gradually.
            </p>
          </div>
        )}

        {error && <div className="form-error" style={{ marginTop: 18 }}>{error}</div>}
      </div>

      <JoinSheet open={joining} onClose={() => setJoining(false)} onJoined={(me) => { setJoining(false); onJoined(me); }} />

      <div className="ob-footer">
        <button className="btn btn-primary btn-block" onClick={next} disabled={busy}>
          {busy ? <span className="spinner" /> : step === STEPS.length - 1 ? <>Start tracking <IconCheck size={18} /></> : <>Continue <IconArrowRight size={18} /></>}
        </button>
        {id === 'name' && onLogout && (
          <button className="btn btn-block" style={{ height: 44, fontSize: 14, color: 'var(--muted)' }} onClick={onLogout}>Sign out</button>
        )}
        {(id === 'photo' || id === 'about') && (
          <button className="btn btn-block" style={{ height: 44, fontSize: 14, color: 'var(--muted)' }} onClick={() => setStep(step + 1)}>Skip for now</button>
        )}
      </div>
    </div>
  );
}
