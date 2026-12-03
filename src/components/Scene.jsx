// Layered, flat-illustration landscape that follows the time of day.
// dawn → peach sunrise, day → sage & sky, dusk → terracotta sunset, night → indigo + moon.
import { useId } from 'react';

const PALETTES = {
  dawn: {
    sky: ['#F4C9AE', '#F8DFCB', '#FBEFE3'], sun: '#FFF4E6', glow: '#FFE2C4',
    far: '#E7B9A0', mid: '#CF957D', lake: '#F6DCCB', near: '#9C7464', hill: '#56705E', tree: '#3B5547', tree2: '#2E4639',
    bird: '#7A5649', text: 'dark',
  },
  day: {
    sky: ['#BFD9DE', '#DCE9E5', '#F3EEE5'], sun: '#FFFBF0', glow: '#FFF6DE',
    far: '#B8CCC6', mid: '#93AFA6', lake: '#DDEAE6', near: '#6E8F82', hill: '#4E7464', tree: '#2F5443', tree2: '#264637',
    bird: '#4D6359', text: 'dark',
  },
  dusk: {
    sky: ['#E9946F', '#F2B48D', '#F7D7BC'], sun: '#FFE7CB', glow: '#FFC9A0',
    far: '#D98E70', mid: '#B76A55', lake: '#F1BFA0', near: '#7F4B44', hill: '#5A3B38', tree: '#3A2A2B', tree2: '#2C2022',
    bird: '#5A2F2C', text: 'dark',
  },
  night: {
    sky: ['#121B36', '#1E2B52', '#33467A'], sun: '#F6F1E2', glow: '#5B6FA8',
    far: '#3D5590', mid: '#2C4074', lake: '#2E4272', near: '#1F2E58', hill: '#17234A', tree: '#0F1834', tree2: '#0B1229',
    bird: '#CBD5F0', text: 'light',
  },
};

function pine(x, y, h, w = h * 0.42) {
  // three stacked, slightly rounded tiers + trunk
  const t = (yy, ww) => `M${x} ${yy - h * 0.42} L${x + ww} ${yy} Q${x} ${yy + h * 0.04} ${x - ww} ${yy} Z`;
  return `${t(y - h * 0.58, w * 0.62)} ${t(y - h * 0.3, w * 0.82)} ${t(y, w)} M${x - 1.4} ${y} h2.8 v${h * 0.1} h-2.8 Z`;
}
function bird(x, y, s = 1) {
  return `M${x - 6 * s} ${y - 2 * s} Q${x - 2.5 * s} ${y - 4 * s} ${x} ${y} Q${x + 2.5 * s} ${y - 4 * s} ${x + 6 * s} ${y - 2 * s}`;
}

const STARS = [
  [30, 30, 1.2], [72, 58, 0.8], [110, 22, 1], [150, 70, 0.7], [196, 34, 1.3], [240, 64, 0.8], [282, 20, 1],
  [330, 52, 0.9], [368, 28, 1.2], [52, 96, 0.7], [128, 112, 0.6], [214, 104, 0.8], [300, 98, 0.6], [380, 86, 0.8],
  [16, 140, 0.6], [262, 130, 0.6],
];

export default function Scene({ phase = 'day', height = 320, fade = true, className = '', style, children }) {
  const p = PALETTES[phase] || PALETTES.day;
  const id = useId().replace(/:/g, '');
  const sunPos = { dawn: [292, 168, 34], day: [300, 92, 26], dusk: [118, 176, 40], night: [304, 82, 22] }[phase];

  return (
    <div className={`scene ${className}`} style={{ position: 'relative', height, overflow: 'hidden', ...style }}>
      <svg viewBox="0 0 400 320" preserveAspectRatio="xMidYMax slice" width="100%" height="100%"
        style={{ position: 'absolute', inset: 0 }} aria-hidden>
        <defs>
          <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={p.sky[0]} />
            <stop offset="0.55" stopColor={p.sky[1]} />
            <stop offset="1" stopColor={p.sky[2]} />
          </linearGradient>
          <radialGradient id={`glow${id}`}>
            <stop offset="0" stopColor={p.glow} stopOpacity="0.9" />
            <stop offset="1" stopColor={p.glow} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`lake${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={p.lake} />
            <stop offset="1" stopColor={p.mid} stopOpacity="0.6" />
          </linearGradient>
          <linearGradient id={`fade${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--bg)', stopOpacity: 0 }} />
            <stop offset="1" style={{ stopColor: 'var(--bg)', stopOpacity: 1 }} />
          </linearGradient>
        </defs>

        <rect width="400" height="320" fill={`url(#sky${id})`} />

        {phase === 'night' && STARS.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill="#F6F1E2" className="twinkle" style={{ animationDelay: `${(i % 5) * 0.7}s` }} />
        ))}

        <circle cx={sunPos[0]} cy={sunPos[1]} r={sunPos[2] * 3.2} fill={`url(#glow${id})`} />
        <circle cx={sunPos[0]} cy={sunPos[1]} r={sunPos[2]} fill={p.sun} className="sun" />
        {phase === 'night' && <circle cx={sunPos[0] + 9} cy={sunPos[1] - 6} r={sunPos[2] * 0.92} fill={p.sky[1]} />}

        {phase === 'day' && (
          <g fill="#FFFFFF" opacity="0.75" className="drift">
            <path d="M40 92c4-10 18-12 24-4 6-6 18-3 19 6 7 0 10 8 4 10H42c-8 0-10-9-2-12Z" />
            <path d="M210 60c3-7 13-8 17-3 4-4 12-2 13 4 5 0 7 6 3 7h-32c-6 0-7-6-1-8Z" opacity="0.8" />
          </g>
        )}

        {/* far ridge */}
        <path d="M0 196 L38 160 L66 178 L112 128 L150 166 L184 146 L226 182 L268 134 L306 160 L344 122 L400 172 V320 H0Z" fill={p.far} />
        {/* mid ridge */}
        <path d="M0 214 L46 184 L88 204 L140 166 L186 206 L232 178 L280 210 L330 172 L372 196 L400 186 V320 H0Z" fill={p.mid} />
        {/* lake */}
        <path d="M0 226 H400 V258 H0Z" fill={`url(#lake${id})`} />
        <g stroke={phase === 'night' ? '#8FA3D6' : '#FFFFFF'} strokeOpacity="0.5" strokeLinecap="round" strokeWidth="1.4">
          <path d="M70 236h38M260 240h52M150 248h26M330 232h22" />
        </g>
        {/* near hills */}
        <path d="M0 244 Q60 222 120 240 T240 236 T400 232 V320 H0Z" fill={p.near} />
        <path d="M0 268 Q80 236 170 262 Q250 284 330 252 Q370 240 400 246 V320 H0Z" fill={p.hill} />

        {/* pines */}
        <g fill={p.tree}>
          <path d={pine(26, 262, 62)} /><path d={pine(52, 258, 48)} /><path d={pine(78, 266, 40)} />
          <path d={pine(338, 254, 58)} /><path d={pine(362, 250, 70)} /><path d={pine(388, 256, 50)} />
          <path d={pine(300, 260, 36)} />
        </g>
        <g fill={p.tree2}>
          <path d={pine(10, 296, 80)} /><path d={pine(44, 300, 64)} />
          <path d={pine(374, 300, 84)} /><path d={pine(346, 304, 56)} />
        </g>
        <path d="M0 300 Q120 280 220 296 T400 292 V320 H0Z" fill={p.tree2} opacity="0.9" />

        {(phase === 'dawn' || phase === 'dusk' || phase === 'day') && (
          <g stroke={p.bird} strokeWidth="1.6" fill="none" strokeLinecap="round" className="birds">
            <path d={bird(150, 96, 1)} /><path d={bird(172, 84, 0.8)} /><path d={bird(192, 102, 0.65)} />
          </g>
        )}

        {fade && <rect y="200" width="400" height="120" fill={`url(#fade${id})`} />}
      </svg>
      {children && <div style={{ position: 'relative', height: '100%' }}>{children}</div>}
    </div>
  );
}

export const sceneTextColor = (phase) => (PALETTES[phase]?.text === 'light' ? '#F4EFE6' : '#1E2721');
