import { useEffect, useState } from 'react';
import Scene from '../components/Scene.jsx';
import Avatar from '../components/Avatar.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { IconPaw, IconChevronLeft, IconLock, IconUser, IconSparkle, IconUsers } from '../components/Icons.jsx';
import { api, isDemo } from '../api/index.js';
import { phaseOf } from '../lib/time.js';

export default function Welcome({ onAuthed, config, invite, initialError = '' }) {
  const [mode, setMode] = useState(null); // null | 'register' | 'login'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const phase = phaseOf();
  const showGoogle = config?.google || isDemo;

  useEffect(() => {
    if (!invite) return;
    api.previewInvite(invite).then(setPreview).catch((e) => setError(e.message));
  }, [invite]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const code = preview?.code;
      const res = mode === 'register' ? await api.register(username, password, code) : await api.login(username, password, code);
      onAuthed(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const google = () => {
    setError('');
    try { api.googleSignIn(preview?.code); setBusy(true); } catch (err) { setError(err.message); }
  };

  const sample = async () => {
    setBusy(true);
    try { onAuthed(await api.startSampleAccount()); } catch (err) { setError(err.message); setBusy(false); }
  };

  const inviteCard = preview && (
    <div className="invite-banner fade-up">
      <Avatar src={api.invitePhotoUrl(preview)} size={52} name={preview.dogName} />
      <div style={{ minWidth: 0 }}>
        <p className="eyebrow" style={{ color: 'var(--gold)' }}>You’re invited</p>
        <p className="h3" style={{ marginTop: 2 }}>Join {preview.dogName}’s pack</p>
        <p className="small">{preview.invitedBy ? `${preview.invitedBy} invited you` : `${preview.memberCount} member${preview.memberCount === 1 ? '' : 's'}`}</p>
      </div>
      <IconUsers size={20} style={{ color: 'var(--muted)', marginLeft: 'auto', flex: 'none' }} />
    </div>
  );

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
            {inviteCard}
            {!preview && <>
              <p className="eyebrow" style={{ color: 'var(--gold)' }}>House training, made calm</p>
              <h1 className="h-display" style={{ marginTop: 12 }}>Every walk,<br />every win.</h1>
              <p className="body" style={{ marginTop: 14, maxWidth: 330 }}>
                Track potty breaks, meals, accidents and water with everyone who walks your pup. See the rhythm and build up to 6-hour holds.
              </p>
            </>}
            {preview && (
              <p className="body" style={{ marginTop: 16 }}>
                Create an account or sign in to log potty breaks for {preview.dogName} and see the whole pack’s history.
              </p>
            )}
            {error && <div className="form-error" style={{ marginTop: 16 }}>{error}</div>}
            <div className="stack" style={{ marginTop: 26 }}>
              <button className="btn btn-primary btn-block" onClick={() => { setMode('register'); setError(''); }}>
                {preview ? 'Create account & join' : 'Get started'}
              </button>
              <button className="btn btn-ghost btn-block" onClick={() => { setMode('login'); setError(''); }}>Sign in</button>
              {isDemo && !preview && (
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
              <span className="eyebrow">{preview ? `Joining ${preview.dogName}’s pack` : mode === 'register' ? 'New account' : 'Welcome back'}</span>
              <span style={{ width: 44 }} />
            </div>
            <h1 className="h1">{mode === 'register' ? 'Create your account' : 'Sign in'}</h1>
            <p className="body" style={{ marginTop: 8 }}>
              {mode === 'register' ? 'Everyone in the family gets their own login. Invite them to your pack after setup.' : 'Pick up right where you left off.'}
            </p>

            {showGoogle && (
              <>
                <div style={{ marginTop: 22 }}>
                  <GoogleButton onClick={google} disabled={busy} label={mode === 'register' ? 'Sign up with Google' : 'Sign in with Google'} />
                </div>
                <div className="or-divider"><span>or with a username</span></div>
              </>
            )}

            <div className="stack" style={{ marginTop: showGoogle ? 0 : 22 }}>
              <label className="field">
                <span className="field-label">Username</span>
                <div className="input-icon">
                  <IconUser size={18} />
                  <input id="username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none"
                    autoCorrect="off" spellCheck="false" autoComplete="username" placeholder="e.g. milo_family" required minLength={3} maxLength={32} />
                </div>
              </label>
              <label className="field">
                <span className="field-label">Password</span>
                <div className="input-icon">
                  <IconLock size={18} />
                  <input id="password" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'} placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'} required minLength={mode === 'register' ? 8 : 1} />
                </div>
              </label>
              {error && <div className="form-error">{error}</div>}
              <button className="btn btn-primary btn-block" disabled={busy} style={{ marginTop: 18 }}>
                {busy ? <span className="spinner" /> : mode === 'register' ? (preview ? 'Create account & join' : 'Create account') : 'Sign in'}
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
