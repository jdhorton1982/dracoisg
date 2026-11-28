import { useEffect, useRef, useState } from 'react';
import { errorText } from '../lib/supabase';
import { photoUrl, uploadPhoto, type Photo } from '../lib/photos';

/** Photos on a record: take one with the camera, add from the library, caption each, remove, open full size. */
export function Photos({ value, onChange, orgId, projectId, recordId, by, disabled, label = 'Photos' }: {
  value: Photo[]; onChange: (v: Photo[]) => void; orgId: string; projectId: string; recordId: string; by?: string; disabled?: boolean; label?: string;
}) {
  const cam = useRef<HTMLInputElement>(null), lib = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const [open, setOpen] = useState<Photo | null>(null);
  // Keep the latest list for uploads that finish one after another.
  const cur = useRef(value); cur.current = value;
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setErr('');
    let list = [...cur.current];
    let i = 0;
    for (const f of files) {
      i++;
      if (!f.type.startsWith('image/')) { setErr(`${f.name} is not a photo.`); continue; }
      setBusy(files.length > 1 ? `Uploading photo ${i} of ${files.length}…` : 'Uploading photo…');
      try { list = [...list, await uploadPhoto({ orgId, projectId, recordId, file: f, by })]; onChange(list); }
      catch (e) { setErr(`${f.name}: ${errorText(e)}`); }
    }
    setBusy('');
  }
  const caption = (i: number, c: string) => onChange(value.map((p, j) => (j === i ? { ...p, caption: c || undefined } : p)));
  return (
    <div className="ph">
      <div className="row between"><span className="ph-label">{label}{value.length ? ` (${value.length})` : ''}</span>
        {!disabled && <div className="row">
          <button type="button" className="btn sm" onClick={() => cam.current?.click()}>Take photo</button>
          <button type="button" className="btn sm" onClick={() => lib.current?.click()}>Add photos</button>
        </div>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={lib} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      {(busy || err) && <p className={`small ${err ? 'error' : 'muted'}`} style={{ margin: '4px 0' }}>{err || busy}</p>}
      {value.length > 0 && (
        <div className="ph-grid">
          {value.map((p, i) => (
            <figure key={p.path} className="ph-item">
              <Thumb p={p} onOpen={() => setOpen(p)} />
              <input className="ph-cap" value={p.caption ?? ''} placeholder="Caption, e.g. W-14 cap pass, north side" maxLength={200} disabled={disabled}
                onChange={(e) => caption(i, e.target.value)} aria-label={`Caption for photo ${i + 1}`} />
              <figcaption className="small muted ph-meta">{p.taken_at ? new Date(p.taken_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''}
                {!disabled && <button type="button" className="link danger ph-rm" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</button>}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {!value.length && !busy && <p className="small muted" style={{ margin: '4px 0 0' }}>No photos yet.</p>}
      {open && <Lightbox p={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function Thumb({ p, onOpen }: { p: Photo; onOpen: () => void }) {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { let on = true; photoUrl(p.path).then((x) => { if (on) setU(x); }); return () => { on = false; }; }, [p.path]);
  return <button type="button" className="ph-thumb" onClick={onOpen} aria-label={`Open ${p.caption || p.name}`}>{u ? <img src={u} alt={p.caption || p.name} loading="lazy" /> : <span className="muted small">Loading…</span>}</button>;
}

function Lightbox({ p, onClose }: { p: Photo; onClose: () => void }) {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { photoUrl(p.path).then(setU); }, [p.path]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="ph-box" role="dialog" aria-label="Photo" onClick={onClose}>
      {u && <img src={u} alt={p.caption || p.name} onClick={(e) => e.stopPropagation()} />}
      <div className="ph-box__cap">{p.caption || p.name}{p.taken_at ? ` · ${new Date(p.taken_at).toLocaleString()}` : ''} <button className="btn sm" onClick={onClose}>Close</button></div>
    </div>
  );
}
