import { useEffect, useState } from 'react';
import Sheet from './Sheet.jsx';
import Avatar from './Avatar.jsx';
import MemberAvatar from './MemberAvatar.jsx';
import { IconX, IconShare, IconCopy, IconRefresh, IconCheck, IconUsers } from './Icons.jsx';
import { api } from '../api/index.js';

/** Create / show / share the pack invite link. */
export function InviteSheet({ open, onClose, dog, photoUrl, members, onToast }) {
  const [invite, setInvite] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr(''); setCopied(false);
    let live = true;
    (async () => {
      try {
        const existing = await api.getInvite();
        const inv = existing || (await api.createInvite());
        if (live) setInvite(inv);
      } catch (e) { if (live) setErr(e.message); }
    })();
    return () => { live = false; };
  }, [open]);

  const link = invite ? api.inviteLink(invite.code) : '';
  const shareText = `Join ${dog.name}’s pack on Paws so we can both log potty breaks. Invite code: ${invite?.code}`;

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { document.getElementById('invite-link')?.select(); }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: `Join ${dog.name}’s pack`, text: shareText, url: link }); } catch { /* cancelled */ }
    } else copy();
  };
  const reset = async () => {
    setBusy(true);
    try { setInvite(await api.createInvite()); onToast('New link created. The old one no longer works.'); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const days = invite ? Math.max(1, Math.round((invite.expiresAt - Date.now()) / 864e5)) : 7;

  return (
    <Sheet open={open} onClose={onClose} label="Invite to pack">
      <div className="sheet-head">
        <span style={{ width: 44 }} />
        <h2 className="h3">Invite to pack</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
      </div>

      <div className="invite-hero">
        <div className="invite-stack">
          <Avatar src={photoUrl} size={76} ring name={dog.name} />
          <div className="invite-faces">
            {members.slice(0, 4).map((m) => <MemberAvatar key={m.id} id={m.id} name={m.name} size={30} ring />)}
          </div>
        </div>
        <p className="body" style={{ marginTop: 16, textAlign: 'center' }}>
          Anyone with this link can sign up or sign in and log for {dog.name}. Everyone sees the same history and insights.
        </p>
      </div>

      <div className="invite-code card card-lg">
        <p className="eyebrow">Invite code</p>
        <p className="code tnum">{invite ? invite.code : <span className="spinner" />}</p>
        <input id="invite-link" className="invite-link" value={link} readOnly onFocus={(e) => e.target.select()} aria-label="Invite link" />
        <p className="small">Expires in {days} day{days === 1 ? '' : 's'}</p>
      </div>

      {err && <div className="form-error" style={{ marginTop: 12 }}>{err}</div>}

      <div className="row" style={{ marginTop: 18 }}>
        <button className="btn btn-primary" style={{ flex: 1.4 }} onClick={share} disabled={!invite}><IconShare size={18} />Share link</button>
        <button className="btn btn-ghost" style={{ flex: 1 }} onClick={copy} disabled={!invite}>
          {copied ? <><IconCheck size={18} />Copied</> : <><IconCopy size={18} />Copy</>}
        </button>
      </div>
      <button className="btn btn-block" style={{ marginTop: 8, height: 44, fontSize: 14, color: 'var(--muted)' }} onClick={reset} disabled={busy || !invite}>
        <IconRefresh size={16} />Reset link
      </button>
    </Sheet>
  );
}

/** Join a pack: either from an invite link (code known) or by typing a code. */
export function JoinSheet({ open, onClose, initialCode = '', onJoined }) {
  const [code, setCode] = useState(initialCode);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { if (open) { setCode(initialCode); setPreview(null); setErr(''); } }, [open, initialCode]);

  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  useEffect(() => {
    if (!open || clean.length !== 8) { setPreview(null); return; }
    let live = true;
    api.previewInvite(clean).then((p) => live && (setPreview(p), setErr(''))).catch((e) => live && (setPreview(null), setErr(e.message)));
    return () => { live = false; };
  }, [open, clean]);

  const join = async () => {
    setBusy(true); setErr('');
    try { onJoined(await api.acceptInvite(clean)); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const fmt = (v) => { const s = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); return s.length > 4 ? `${s.slice(0, 4)}-${s.slice(4)}` : s; };

  return (
    <Sheet open={open} onClose={onClose} label="Join a pack">
      <div className="sheet-head">
        <span style={{ width: 44 }} />
        <h2 className="h3">Join a pack</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><IconX size={18} /></button>
      </div>
      <p className="body" style={{ textAlign: 'center', marginBottom: 18 }}>Enter the code from your invite to share a dog with the rest of the family.</p>
      <input className="input input-xl tnum" value={fmt(code)} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-2345"
        autoCapitalize="characters" autoCorrect="off" spellCheck="false" inputMode="text" aria-label="Invite code" style={{ letterSpacing: '0.12em' }} />
      {preview && (
        <div className="join-preview card card-lg fade-up">
          <Avatar src={api.invitePhotoUrl(preview)} size={56} name={preview.dogName} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p className="h3">{preview.dogName}’s pack</p>
            <p className="small">{preview.invitedBy ? `Invited by ${preview.invitedBy} · ` : ''}{preview.memberCount} member{preview.memberCount === 1 ? '' : 's'}</p>
          </div>
          <IconUsers size={20} style={{ color: 'var(--muted)' }} />
        </div>
      )}
      {err && <div className="form-error" style={{ marginTop: 14 }}>{err}</div>}
      <button className="btn btn-primary btn-block" style={{ marginTop: 20 }} onClick={join} disabled={!preview || busy}>
        {busy ? <span className="spinner" /> : preview ? `Join ${preview.dogName}’s pack` : 'Join pack'}
      </button>
    </Sheet>
  );
}
