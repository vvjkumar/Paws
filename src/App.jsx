import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, isDemo } from './api/index.js';
import Welcome from './screens/Welcome.jsx';
import Onboarding from './screens/Onboarding.jsx';
import Home from './screens/Home.jsx';
import History from './screens/History.jsx';
import Insights from './screens/Insights.jsx';
import Profile from './screens/Profile.jsx';
import TabBar from './components/TabBar.jsx';
import LogSheet from './components/LogSheet.jsx';
import Sheet from './components/Sheet.jsx';
import Toast from './components/Toast.jsx';
import { IconPaw, IconUsers } from './components/Icons.jsx';
import { waterStatus, lastOfType } from './lib/stats.js';
import { DAY, fmtDuration } from './lib/time.js';
import { EVENT_META } from './components/events.jsx';

const TABS = ['home', 'history', 'insights', 'profile'];
const tabFromHash = () => { const t = location.hash.replace('#', ''); return TABS.includes(t) ? t : 'home'; };
const sortEvents = (evs) => [...evs].sort((a, b) => a.occurredAt - b.occurredAt || a.id - b.id);
const SYNC_MS = 30_000;

function safeReplace(url) { try { history.replaceState(null, '', url); } catch { /* sandboxed */ } }

/** Read one-time things from the URL (invite links, OAuth results), then clean the URL. */
function readLaunchParams() {
  const out = { invite: null, authError: null, notice: null };
  try {
    const params = new URLSearchParams(location.search);
    const path = location.pathname.match(/\/join\/([A-Za-z0-9-]{8,9})\/?$/);
    const hash = location.hash.match(/^#join-([A-Za-z0-9-]{8,9})$/);
    out.invite = path?.[1] || hash?.[1] || params.get('invite');
    out.authError = params.get('auth_error');
    out.notice = params.get('notice');
    if (out.invite || out.authError || out.notice) {
      const keepHash = TABS.includes(location.hash.slice(1)) ? location.hash : '';
      safeReplace((path ? '/' : location.pathname) + keepHash);
    }
  } catch { /* ignore */ }
  return out;
}

function useNow(ms = 20000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    const vis = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, [ms]);
  return now;
}

function Splash() {
  return (
    <div className="splash">
      <span className="brand-mark big"><IconPaw size={34} /></span>
    </div>
  );
}

export default function App() {
  const launch = useRef(readLaunchParams()).current;
  const [boot, setBoot] = useState('loading'); // loading | ready | error
  const [config, setConfig] = useState({ google: false });
  const [me, setMe] = useState(null); // { user, dog, role, members }
  const [events, setEvents] = useState([]);
  const [tab, setTabState] = useState(tabFromHash);
  const [sheet, setSheet] = useState(null);
  const [toast, setToast] = useState(null);
  const [notice, setNotice] = useState(null); // { title, body }
  const [pendingInvite, setPendingInvite] = useState(launch.invite);
  const now = useNow();

  const user = me?.user || null;
  const dog = me?.dog || null;

  const notify = useCallback((text) => setToast({ text, id: Date.now() }), []);
  const setDog = useCallback((d) => setMe((m) => (m ? { ...m, dog: d } : m)), []);

  const loadEvents = useCallback(async () => {
    const t = Date.now();
    setEvents(sortEvents(await api.listEvents(t - 120 * DAY, t + DAY)));
  }, []);

  /** Apply a fresh "me" payload from the server and load the log if there's a dog. */
  const applyMe = useCallback(async (next) => {
    setMe(next && next.user ? { user: next.user, dog: next.dog, role: next.role, members: next.members || [] } : null);
    if (next?.dog) await loadEvents(); else setEvents([]);
  }, [loadEvents]);

  /** Signed in and holding an invite: try to join (server refuses if already in another pack). */
  const consumeInvite = useCallback(async (code) => {
    setPendingInvite(null);
    try {
      const next = await api.acceptInvite(code);
      await applyMe(next);
      if (next.dog) notify(`You’re in ${next.dog.name}’s pack`);
    } catch (e) {
      setNotice({ title: 'Couldn’t join that pack', body: e.message });
    }
  }, [applyMe, notify]);

  useEffect(() => {
    (async () => {
      try {
        const [cfg, current] = await Promise.all([api.config(), api.me()]);
        setConfig(cfg);
        await applyMe(current);
        if (launch.authError) {
          if (current) setNotice({ title: 'Heads up', body: launch.authError });
        }
        if (launch.notice === 'google_linked') notify('Google connected. You can use it to sign in.');
        if (current && launch.invite) await consumeInvite(launch.invite);
        setBoot('ready');
      } catch {
        setBoot('error');
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the pack in sync: other people log too. Refreshes on an interval,
  // when the app comes back to the foreground, and on every tab switch.
  const syncing = useRef(false);
  const sync = useCallback(async () => {
    if (document.visibilityState !== 'visible' || syncing.current) return;
    syncing.current = true;
    try {
      const current = await api.me();
      if (!current) { setMe(null); setEvents([]); return; }
      setMe({ user: current.user, dog: current.dog, role: current.role, members: current.members || [] });
      if (current.dog) await loadEvents(); else setEvents([]);
    } catch { /* offline: try again later */ } finally { syncing.current = false; }
  }, [loadEvents]);

  useEffect(() => {
    if (!user) return;
    const id = setInterval(sync, SYNC_MS);
    document.addEventListener('visibilitychange', sync);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', sync); };
  }, [user?.id, sync]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onHash = () => {
      const m = location.hash.match(/^#join-([A-Za-z0-9-]{8,9})$/);
      if (m) { safeReplace(location.pathname); if (user) consumeInvite(m[1]); else setPendingInvite(m[1]); return; }
      setTabState(tabFromHash());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [user, consumeInvite]);

  const people = useMemo(() => new Map((me?.members || []).map((m) => [m.id, m.id === user?.id ? 'You' : m.name.split(' ')[0]])), [me, user]);

  const setTab = (t) => {
    if (t === tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    safeReplace(`#${t}`);
    setTabState(t);
    window.scrollTo(0, 0);
    sync();
  };

  const onAuthed = async (res) => {
    setPendingInvite(null);
    await applyMe(res);
    if (res.inviteError) setNotice({ title: 'Couldn’t join that pack', body: res.inviteError });
    else if (res.dog && res.role === 'member') notify(`You’re in ${res.dog.name}’s pack`);
  };

  const logout = async (alreadyGone) => {
    if (!alreadyGone) await api.logout().catch(() => {});
    setMe(null); setEvents([]);
    safeReplace(isDemo ? location.pathname : '/');
    setTabState('home');
  };

  const create = async (ev) => {
    const prevPotty = lastOfType(events.filter((e) => e.occurredAt < ev.occurredAt), 'potty');
    const saved = await api.createEvent(ev);
    setEvents((cur) => sortEvents([...cur, saved]));
    let msg = `${EVENT_META[saved.type].label} logged`;
    if (saved.type === 'potty') {
      msg = saved.pee && saved.poop ? 'Pee + poop logged' : saved.pee ? 'Pee logged' : 'Poop logged';
      if (prevPotty) msg += ` · ${fmtDuration(saved.occurredAt - prevPotty.occurredAt)} hold`;
    }
    notify(msg);
  };
  const update = async (id, patch) => {
    const saved = await api.updateEvent(id, patch);
    setEvents((cur) => sortEvents(cur.map((e) => (e.id === id ? saved : e))));
    notify('Changes saved');
  };
  const remove = async (id) => {
    await api.deleteEvent(id);
    setEvents((cur) => cur.filter((e) => e.id !== id));
    notify('Entry deleted');
  };

  if (boot === 'loading') return <Splash />;
  if (boot === 'error') {
    return (
      <div className="splash" style={{ flexDirection: 'column', gap: 16, padding: 32, textAlign: 'center' }}>
        <span className="brand-mark big"><IconPaw size={34} /></span>
        <p className="body">Can’t reach Paws right now.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>Try again</button>
      </div>
    );
  }

  let content;
  if (!user) {
    content = <Welcome onAuthed={onAuthed} config={config} invite={pendingInvite} initialError={launch.authError || ''} />;
  } else if (!dog) {
    content = (
      <Onboarding
        onDone={async (d) => { await applyMe(await api.me()); safeReplace('#home'); setTabState('home'); notify(`Welcome, ${d.name}!`); }}
        onJoined={async (next) => { await applyMe(next); safeReplace('#home'); setTabState('home'); notify(`You’re in ${next.dog.name}’s pack`); }}
        onLogout={() => logout()}
      />
    );
  } else {
    const photoUrl = api.photoUrl(dog);
    const shared = { dog, events, now, photoUrl, people };
    const openLog = (type) => setSheet(type ? { kind: 'new', type } : { kind: 'choose' });
    const openEdit = (event) => setSheet({ kind: 'edit', event });
    content = (
      <>
        <main key={tab}>
          {tab === 'home' && <Home {...shared} onLog={openLog} onEdit={openEdit} onTab={setTab} />}
          {tab === 'history' && <History {...shared} onEdit={openEdit} />}
          {tab === 'insights' && <Insights {...shared} />}
          {tab === 'profile' && (
            <Profile {...shared} me={me} config={config} onDog={setDog} onMe={applyMe}
              onLogout={logout} onToast={notify} onReload={loadEvents} />
          )}
        </main>
        <TabBar tab={tab} onTab={setTab} onLog={() => openLog(null)} />
        <LogSheet mode={sheet} onClose={() => setSheet(null)} onCreate={create} onUpdate={update} onDelete={remove}
          waterAway={waterStatus(events).away} dogName={dog.name} />
      </>
    );
  }

  return (
    <div className="app-frame">
      {content}
      <Sheet open={!!notice} onClose={() => setNotice(null)} label={notice?.title || 'Notice'}>
        <div style={{ textAlign: 'center', padding: '8px 4px 0' }}>
          <span className="ev-icon ev-water" style={{ margin: '0 auto', width: 56, height: 56 }}><IconUsers size={26} /></span>
          <h2 className="h2" style={{ marginTop: 16 }}>{notice?.title}</h2>
          <p className="body" style={{ marginTop: 8 }}>{notice?.body}</p>
          <button className="btn btn-primary btn-block" style={{ marginTop: 24 }} onClick={() => setNotice(null)}>OK</button>
        </div>
      </Sheet>
      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
