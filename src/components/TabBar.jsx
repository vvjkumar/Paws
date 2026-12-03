import { IconHome, IconList, IconChart, IconUser, IconPlus } from './Icons.jsx';

const TABS = [
  { id: 'home', label: 'Today', Icon: IconHome },
  { id: 'history', label: 'History', Icon: IconList },
  null,
  { id: 'insights', label: 'Insights', Icon: IconChart },
  { id: 'profile', label: 'Profile', Icon: IconUser },
];

export default function TabBar({ tab, onTab, onLog }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => t === null ? (
        <button key="fab" className="fab" onClick={onLog} aria-label="Log an event"><IconPlus size={26} /></button>
      ) : (
        <button key={t.id} className="tab" aria-current={tab === t.id ? 'page' : undefined} onClick={() => onTab(t.id)}>
          <t.Icon size={23} sw={tab === t.id ? 2 : 1.7} />
          <span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
