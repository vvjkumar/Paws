// Circular progress ring with a soft track and gold "goal reached" state.
export default function Ring({ value = 0, size = 220, stroke = 14, color = 'var(--primary)', track = 'var(--surface-3)', children, ticks = 0 }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div style={{ position: 'relative', width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {ticks > 0 && Array.from({ length: ticks }, (_, i) => {
          const a = (i / ticks) * 2 * Math.PI;
          const r1 = r - stroke / 2 - 7, r2 = r1 - 4;
          return <line key={i} x1={size / 2 + r1 * Math.cos(a)} y1={size / 2 + r1 * Math.sin(a)} x2={size / 2 + r2 * Math.cos(a)} y2={size / 2 + r2 * Math.sin(a)} stroke="var(--line-strong)" strokeWidth="1.5" strokeLinecap="round" />;
        })}
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v)}
          style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(.22,1,.36,1), stroke .4s' }} />
        {v > 0.01 && (
          <circle cx={size / 2 + r * Math.cos(2 * Math.PI * v)} cy={size / 2 + r * Math.sin(2 * Math.PI * v)} r={stroke / 2 + 3}
            fill="var(--surface)" stroke={color} strokeWidth="3" style={{ transition: 'all 1.2s cubic-bezier(.22,1,.36,1)' }} />
        )}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>{children}</div>
    </div>
  );
}
