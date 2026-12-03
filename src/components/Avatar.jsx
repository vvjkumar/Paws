import { IconPaw } from './Icons.jsx';

export default function Avatar({ src, size = 48, ring = false, name, style }) {
  return (
    <div className="avatar" style={{
      width: size, height: size,
      boxShadow: ring ? '0 0 0 3px var(--bg), 0 0 0 4.5px var(--gold), 0 8px 24px rgba(0,0,0,.12)' : undefined,
      ...style,
    }}>
      {src ? <img src={src} alt={name ? `${name}’s photo` : ''} draggable="false" />
        : <IconPaw size={size * 0.46} style={{ color: 'var(--gold)' }} />}
    </div>
  );
}
