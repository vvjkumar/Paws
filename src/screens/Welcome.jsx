import { useState } from 'react';
import Scene from '../components/Scene.jsx';
import { IconPaw, IconChevronLeft, IconLock, IconUser, IconSparkle } from '../components/Icons.jsx';
import { api, isDemo } from '../api/index.js';
import { phaseOf } from '../lib/time.js';

export default function Welcome({ onAuthed }) {
  const [mode, setMode] = useState(null); // null | 'register' | 'login'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const phase = phaseOf();

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = mode === 'register' ? await api.register(username, password) : await api.login(username, password);
      onAuthed(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const sample = async () => {
    setBusy(true);
    try { onAuthed(await api.startSampleAccount()); } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <div className="welcome">
      <Scene phase={phase} height="64dvh" className="welcome-scene">
        <div className="welcome-brand fade-up" style={{ color: phase === 'night' ? '#F4EFE6' : '#1E2721' }}>
          <span className="brand-mark"><IconPaw size={22} /></span>
          <span className="brand-word">Paws</span>
        </div>
      </Scene>

      <div className={`welcome-panel ${mode ? 'expanded' : ''}`}>
        {!mode ? (
          <div className="fade-up delay-2">
            <p className="eyebrow" style={{ color: 'var(--gold)' }}>House training, made calm</p>
            <h1 className="h-display" style={{ marginTop: 12 }}>Every walk,<br />every win.</h1>
            <p className="body" style={{ marginTop: 14, maxWidth: 330 }}>
              Track potty breaks, meals, accidents and water. See the rhythm, and build up to 6-hour holds and 3 breaks a day.
            </p>
            <div className="stack" style={{ marginTop: 28 }}>
              <button className="btn btn-primary btn-block" onClick={() => setMode('register')}>Get started</button>
              <button className="btn btn-ghost btn-block" onClick={() => setMode('login')}>Sign in</button>
              {isDemo && (
                <button className="btn btn-block" style={{ height: 44, fontSize: 14, color: 'var(--ink-2)' }} onClick={sample} disabled={busy}>
                  <IconSparkle size={18} /> Explore with a sample pup
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="fade-up" autoComplete="on">
            <div className="row between" style={{ marginBottom: 18 }}>
              <button type="button" className="icon-btn" onClick={() => { setMode(null); setError(''); }} aria-label="Back"><IconChevronLeft size={20} /></button>
              <span className="eyebrow">{mode === 'register' ? 'Step 1 of 5' : 'Welcome back'}</span>
              <span style={{ width: 44 }} />
            </div>
            <h1 className="h1">{mode === 'register' ? 'Create your account' : 'Sign in'}</h1>
            <p className="body" style={{ marginTop: 8 }}>
              {mode === 'register' ? 'Share one login with everyone who walks your pup.' : 'Pick up right where you left off.'}
            </p>
            <div className="stack" style={{ marginTop: 22 }}>
              <label className="field">
                <span className="field-label">Username</span>
                <div className="input-icon">
                  <IconUser size={18} />
                  <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none"
                    autoCorrect="off" spellCheck="false" autoComplete="username" placeholder="e.g. milo_family" required minLength={3} maxLength={32} />
                </div>
              </label>
              <label className="field">
                <span className="field-label">Password</span>
                <div className="input-icon">
                  <IconLock size={18} />
                  <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'} placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'} required minLength={mode === 'register' ? 8 : 1} />
                </div>
              </label>
              {error && <div className="form-error">{error}</div>}
              <button className="btn btn-primary btn-block" disabled={busy} style={{ marginTop: 18 }}>
                {busy ? <span className="spinner" /> : mode === 'register' ? 'Create account' : 'Sign in'}
              </button>
              <p className="small" style={{ textAlign: 'center' }}>
                {mode === 'register' ? 'Already have an account? ' : 'New to Paws? '}
                <button type="button" className="text-link" onClick={() => { setMode(mode === 'register' ? 'login' : 'register'); setError(''); }}>
                  {mode === 'register' ? 'Sign in' : 'Create one'}
                </button>
              </p>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
