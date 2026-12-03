import { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';

/** Bottom sheet with slide/fade transitions. `onClose` is called after the exit animation. */
export default function Sheet({ open, onClose, children, label }) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) { setMounted(true); setClosing(false); }
    else if (mounted) { setClosing(true); const t = setTimeout(() => { setMounted(false); setClosing(false); }, 260); return () => clearTimeout(t); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => onClose?.(), [onClose]);

  useEffect(() => {
    if (!mounted) return;
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [mounted, close]);

  if (!mounted) return null;
  return createPortal(
    <>
      <div className={`sheet-backdrop ${closing ? 'closing' : ''}`} onClick={close} />
      <div className={`sheet ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        <div className="grabber" />
        {children}
      </div>
    </>,
    document.body,
  );
}
