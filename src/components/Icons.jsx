// Hand-drawn, rounded 24px icon set (stroke = currentColor).
const base = (size, sw) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: sw, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
});

const make = (paths, defaultSw = 1.7) =>
  function Icon({ size = 22, sw = defaultSw, ...rest }) {
    return <svg {...base(size, sw)} {...rest}>{paths}</svg>;
  };

export const IconHome = make(<><path d="M3.5 10.5 12 4l8.5 6.5" /><path d="M5.5 9v9.5a1.5 1.5 0 0 0 1.5 1.5h3v-5.5h4V20h3a1.5 1.5 0 0 0 1.5-1.5V9" /></>);
export const IconChart = make(<><path d="M4 20h16" /><rect x="5.5" y="11" width="3" height="6" rx="1.2" /><rect x="10.5" y="6" width="3" height="11" rx="1.2" /><rect x="15.5" y="13" width="3" height="4" rx="1.2" /></>);
export const IconClock = make(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const IconCalendar = make(<><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>);
export const IconList = make(<><path d="M9 6.5h11M9 12h11M9 17.5h11" /><circle cx="4.5" cy="6.5" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="17.5" r="1" /></>);
export const IconUser = make(<><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" /></>);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />, 2.2);
export const IconX = make(<path d="M6 6l12 12M18 6 6 18" />, 2);
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />, 2.2);
export const IconChevronRight = make(<path d="m9.5 6 6 6-6 6" />, 2);
export const IconChevronLeft = make(<path d="m14.5 6-6 6 6 6" />, 2);
export const IconArrowRight = make(<path d="M5 12h14m-5-5 5 5-5 5" />, 2);
export const IconCamera = make(<><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" /><circle cx="12" cy="13" r="3.5" /></>);
export const IconTrash = make(<><path d="M4.5 7h15M10 7V5h4v2M6.5 7l.8 11.5A1.6 1.6 0 0 0 8.9 20h6.2a1.6 1.6 0 0 0 1.6-1.5L17.5 7" /></>);
export const IconLogout = make(<><path d="M14 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H14" /><path d="M10 12h10m-3.5-3.5L20 12l-3.5 3.5" /></>);
export const IconFlame = make(<path d="M12 21c3.9 0 6.5-2.6 6.5-6.2 0-3.6-2.5-5.4-3.4-8.3-.3 1.6-1.1 2.7-2.2 3.3C13 6.5 11.4 4.2 9 3c.4 3.1-1.5 5-2.8 6.8C5.3 11 5.5 12.5 5.5 14.8 5.5 18.4 8.1 21 12 21Z" />);
export const IconTarget = make(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.8" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></>);
export const IconSun = make(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>);
export const IconMoon = make(<path d="M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a7.8 7.8 0 1 0 10 10Z" />);
export const IconNote = make(<><path d="M6 4h9l4 4v11.5a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5v-15A.5.5 0 0 1 6 4Z" /><path d="M9 12h6M9 15.5h4" /></>);
export const IconEdit = make(<><path d="M4.5 19.5h4l10-10a2.8 2.8 0 0 0-4-4l-10 10z" /><path d="m13.5 6.5 4 4" /></>);
export const IconSparkle = make(<path d="M12 3.5c.6 4.3 2.2 5.9 6.5 6.5-4.3.6-5.9 2.2-6.5 6.5-.6-4.3-2.2-5.9-6.5-6.5 4.3-.6 5.9-2.2 6.5-6.5ZM18.5 15.5c.3 1.8 1 2.5 2.5 2.7-1.5.3-2.2 1-2.5 2.8-.3-1.8-1-2.5-2.5-2.8 1.5-.2 2.2-.9 2.5-2.7Z" />);
export const IconLock = make(<><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>);
export const IconShield = make(<><path d="M12 3.5 5 6v5.5c0 4.2 3 7.6 7 9 4-1.4 7-4.8 7-9V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>);
export const IconCake = make(<><path d="M4.5 20h15v-6.5a2 2 0 0 0-2-2h-11a2 2 0 0 0-2 2z" /><path d="M4.5 15.5c1.3 1 2.5 1 3.75 0s2.5-1 3.75 0 2.5 1 3.75 0 2.5-1 3.75 0M12 11.5V8" /><path d="M12 4.5c.8.8.8 1.8 0 2.5-.8-.7-.8-1.7 0-2.5Z" /></>);

// Domain icons ---------------------------------------------------------------
export const IconPaw = ({ size = 22, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...rest}>
    <ellipse cx="12" cy="15.6" rx="4.6" ry="3.9" />
    <ellipse cx="5.6" cy="10.6" rx="1.9" ry="2.4" transform="rotate(-18 5.6 10.6)" />
    <ellipse cx="9.4" cy="6.6" rx="1.95" ry="2.55" transform="rotate(-6 9.4 6.6)" />
    <ellipse cx="14.6" cy="6.6" rx="1.95" ry="2.55" transform="rotate(6 14.6 6.6)" />
    <ellipse cx="18.4" cy="10.6" rx="1.9" ry="2.4" transform="rotate(18 18.4 10.6)" />
  </svg>
);
export const IconDrop = make(<path d="M12 3.5s-6 6.6-6 11a6 6 0 0 0 12 0c0-4.4-6-11-6-11Z" />);
export const IconPoop = make(<><path d="M7 19.5h10a2.8 2.8 0 0 0 .9-5.5 2.6 2.6 0 0 0-1.9-3.9c.2-.4.3-.8.3-1.2A2.9 2.9 0 0 0 13.4 6c.2-1.2-.4-2.1-1.4-2.5.2 1.3-.9 2.4-2.6 2.6A2.8 2.8 0 0 0 7.8 10c-1.3.2-2.3 1.4-2 2.8.1.4.2.7.4 1A2.8 2.8 0 0 0 7 19.5Z" /></>);
export const IconBowl = make(<><path d="M3.5 12h17a8.5 8.5 0 0 1-17 0Z" /><path d="M8 20.5h8" /><path d="M9 8.5c0-1.4 1-1.4 1-2.8M13 8.5c0-1.4 1-1.4 1-2.8" /></>);
export const IconAlert = make(<><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5" /><circle cx="12" cy="17" r=".6" fill="currentColor" /></>);
export const IconWaterOff = make(<><path d="M5.5 6h13l-1.4 13a1.5 1.5 0 0 1-1.5 1.3H8.4A1.5 1.5 0 0 1 6.9 19z" /><path d="M6.3 11.5c2-.9 3.8-.9 5.7 0s3.8.9 5.7 0" /><path d="M20.5 3.5l-17 17" /></>);
export const IconWater = make(<><path d="M5.5 6h13l-1.4 13a1.5 1.5 0 0 1-1.5 1.3H8.4A1.5 1.5 0 0 1 6.9 19z" /><path d="M6.3 11.5c2-.9 3.8-.9 5.7 0s3.8.9 5.7 0" /></>);
export const IconHouse = make(<><path d="M4 11 12 4.5 20 11" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-4.5a2 2 0 0 1 4 0V20" /></>);
export const IconUsers = make(<><circle cx="9" cy="8.5" r="3.3" /><path d="M2.8 19c.9-3.2 3.3-5 6.2-5s5.3 1.8 6.2 5" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 5.9M17.6 14.3c1.8.6 3 2.2 3.6 4.7" /></>);
export const IconShare = make(<><path d="M12 15V3.5m-4 4 4-4 4 4" /><path d="M7.5 10.5H6.5A1.5 1.5 0 0 0 5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7a1.5 1.5 0 0 0-1.5-1.5h-1" /></>);
export const IconCopy = make(<><rect x="8.5" y="8.5" width="11" height="11" rx="2.2" /><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></>);
export const IconRefresh = make(<><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /></>);
export const IconDoor = make(<><path d="M5.5 20.5h13" /><path d="M7 20.5V4.5A1 1 0 0 1 8 3.5h8a1 1 0 0 1 1 1v16" /><circle cx="14" cy="12.5" r=".9" fill="currentColor" /></>);
