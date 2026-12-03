import { IconPaw, IconBowl, IconAlert, IconWaterOff, IconWater, IconDrop, IconPoop } from './Icons.jsx';

export const EVENT_META = {
  potty: { label: 'Potty break', short: 'Potty', Icon: IconPaw, cls: 'ev-potty', blurb: 'Outside, pee and/or poop' },
  meal: { label: 'Meal', short: 'Meal', Icon: IconBowl, cls: 'ev-meal', blurb: 'Breakfast, dinner or a snack' },
  accident: { label: 'Accident', short: 'Accident', Icon: IconAlert, cls: 'ev-accident', blurb: 'An oops inside the house' },
  water_away: { label: 'Water away', short: 'Water up', Icon: IconWaterOff, cls: 'ev-water', blurb: 'Bowl picked up for the night' },
  water_back: { label: 'Water back', short: 'Water down', Icon: IconWater, cls: 'ev-water', blurb: 'Bowl back down in the morning' },
};

export function EventIcon({ type, size = 44 }) {
  const m = EVENT_META[type];
  return (
    <span className={`ev-icon ${m.cls}`} style={{ width: size, height: size, borderRadius: size * 0.34 }}>
      <m.Icon size={size * 0.5} />
    </span>
  );
}

export function PeePoopBadges({ e }) {
  if (e.type !== 'potty' && e.type !== 'accident') return null;
  return (
    <span className="row" style={{ gap: 6 }}>
      {e.pee && <span className="badge badge-pee"><IconDrop size={11} sw={2.4} />Pee</span>}
      {e.poop && <span className="badge badge-poop"><IconPoop size={11} sw={2.2} />Poop</span>}
    </span>
  );
}

export function eventTitle(e) {
  if (e.type === 'potty' && e.pee && e.poop) return 'Pee + poop';
  if (e.type === 'potty') return e.pee ? 'Pee break' : 'Poop break';
  if (e.type === 'accident') return e.pee && e.poop ? 'Accident: pee + poop' : e.pee ? 'Accident: pee' : 'Accident: poop';
  if (e.type === 'meal') return e.note && e.note.length <= 18 ? e.note : 'Meal';
  return EVENT_META[e.type].label;
}
