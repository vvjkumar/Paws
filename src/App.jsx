import { useCallback, useEffect, useState } from 'react';
import { api } from './api/index.js';
import Welcome from './screens/Welcome.jsx';
import Onboarding from './screens/Onboarding.jsx';
import Home from './screens/Home.jsx';
import History from './screens/History.jsx';
import Insights from './screens/Insights.jsx';
import Profile from './screens/Profile.jsx';
import TabBar from './components/TabBar.jsx';
import LogSheet from './components/LogSheet.jsx';
import Toast from './components/Toast.jsx';
import { IconPaw } from './components/Icons.jsx';
import { waterStatus, lastOfType } from './lib/stats.js';
import { DAY, fmtDuration } from './lib/time.js';
import { EVENT_META } from './components/events.jsx';

const TABS = ['home', 'history', 'insights', 'profile'];
const tabFromHash = () => { const t = location.hash.replace('#', ''); return TABS.includes(t) ? t : 'home'; };
const sortEvents = (evs) => [...evs].sort((a, b) => a.occurredAt - b.occurredAt || a.id - b.id);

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
  const [boot, setBoot] = useState('loading'); // loading | ready | error
  const [user, setUser] = useState(null);
  const [dog, setDog] = useState(null);
  const [events, setEvents] = useState([]);
  const [tab, setTabState] = useState(tabFromHash);
  const [sheet, setSheet] = useState(null);
  const [toast, setToast] = useState(null);
  const now = useNow();

  const notify = useCallback((text) => setToast({ text, id: Date.now() }), []);

  const loadEvents = useCallback(async () => {
    const t = Date.now();
    setEvents(sortEvents(await api.listEvents(t - 120 * DAY, t + DAY)));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await api.me();
        if (me) { setUser(me.user); setDog(me.dog); if (me.dog) await loadEvents(); }
        setBoot('ready');
      } catch {
        setBoot('error');
      }
    })();
  }, [loadEvents]);

  useEffect(() => {
    const onHash = () => setTabState(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const setTab = (t) => {
    if (t === tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    history.replaceState(null, '', `#${t}`);
    setTabState(t);
    window.scrollTo(0, 0);
  };

  const onAuthed = async ({ user: u, dog: d }) => {
    setUser(u); setDog(d);
    if (d) await loadEvents();
  };

  const logout = async (alreadyGone) => {
    if (!alreadyGone) await api.logout().catch(() => {});
    setUser(null); setDog(null); setEvents([]);
    history.replaceState(null, '', '#');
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
  if (!user) content = <Welcome onAuthed={onAuthed} />;
  else if (!dog) content = <Onboarding onDone={async (d) => { setDog(d); await loadEvents(); history.replaceState(null, '', '#home'); setTabState('home'); notify(`Welcome, ${d.name}!`); }} />;
  else {
    const photoUrl = api.photoUrl(dog);
    const shared = { dog, events, now, photoUrl };
    const openLog = (type) => setSheet(type ? { kind: 'new', type } : { kind: 'choose' });
    const openEdit = (event) => setSheet({ kind: 'edit', event });
    content = (
      <>
        <main key={tab}>
          {tab === 'home' && <Home {...shared} onLog={openLog} onEdit={openEdit} onTab={setTab} />}
          {tab === 'history' && <History {...shared} onEdit={openEdit} />}
          {tab === 'insights' && <Insights {...shared} />}
          {tab === 'profile' && <Profile {...shared} user={user} onDog={setDog} onLogout={logout} onToast={notify} onReload={loadEvents} />}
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
      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
