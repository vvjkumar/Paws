// Initials avatar for pack members. Hue is derived from the name so each person keeps a colour.
const TONES = [
  ['var(--primary-soft)', 'var(--primary)'],
  ['var(--gold-soft)', 'color-mix(in srgb, var(--gold) 75%, var(--ink))'],
  ['var(--terracotta-soft)', 'var(--terracotta)'],
  ['var(--sea-soft)', 'var(--sea)'],
  ['var(--brown-soft)', 'var(--brown)'],
];
export function toneFor(id) { return TONES[Math.abs(Number(id) || 0) % TONES.length]; }
export function initials(name = '?') {
  const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
}
export default function MemberAvatar({ id, name, size = 40, ring = false }) {
  const [bg, fg] = toneFor(id);
  return (
    <span className="member-avatar" style={{
      width: size, height: size, background: bg, color: fg, fontSize: size * 0.36,
      boxShadow: ring ? '0 0 0 2.5px var(--surface)' : undefined,
    }} aria-hidden>{initials(name)}</span>
  );
}
