import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { OrgRole } from '../lib/supabase';
import type { Project } from '../lib/pm';
import { Kpi, ProjectHeader } from '../components/PmParts';
import { Thumb } from '../components/Photos';
import { photoUrl } from '../lib/photos';
import { dayOf, filterGallery, loadGallery, type GalleryItem } from '../lib/gallery';
import { openPdf, photoReportPdf } from '../lib/recordPdf';

const REPORT_MAX = 300;
const fday = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** Every QC photo on the project, newest first, grouped by day; filter, open the record it belongs to, or print a photo report. */
export function GalleryPage({ p }: { p: Project; myRole: OrgRole | null }) {
  const { orgId = '' } = useParams();
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [err, setErr] = useState('');
  const [mod, setMod] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { loadGallery(p.id).then((r) => { setItems(r.items); if (r.error) setErr(r.error); }); }, [p.id]);

  const all = items ?? [];
  const shown = useMemo(() => filterGallery(all, { module: mod, from, to, q }), [all, mod, from, to, q]);
  const days = useMemo(() => { const m = new Map<string, GalleryItem[]>(); for (const i of shown) { const d = dayOf(i.when); m.set(d, [...(m.get(d) ?? []), i]); } return [...m]; }, [shown]);
  const sources = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of all) i.source === 'form' ? m.set('_forms', 'Forms') : m.set(i.module, i.moduleName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const records = new Set(shown.map((i) => i.recordId)).size;
  const thisWeek = all.filter((i) => Date.now() - new Date(i.when).getTime() < 7 * 864e5).length;

  const link = (i: GalleryItem) => i.source === 'qc'
    ? `/org/${orgId}/m/${i.module}?p=${p.id}&t=${i.tab}&o=${i.recordId}`
    : `/org/${orgId}/projects/${p.id}/forms?f=${i.recordId}`;
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function report() {
    const pick = sel.size ? shown.filter((i) => sel.has(i.key)) : shown;
    if (!pick.length) return;
    if (pick.length > REPORT_MAX) { setErr(`A photo report takes up to ${REPORT_MAX} photos. Narrow the filter or select the ones you need (${pick.length} now).`); return; }
    setBusy(true); setErr('');
    try {
      const filter = [mod && sources.find(([k]) => k === mod)?.[1], from && `from ${from}`, to && `to ${to}`, q && `"${q}"`, sel.size && 'selected'].filter(Boolean).join(' · ');
      const { bytes, fileName } = await photoReportPdf({ orgId: p.org_id, project: p, title: 'Photo report', filter,
        photos: pick.map((i) => ({ ...i, ref: `${i.moduleName} · ${i.where}`, day: dayOf(i.when) })) });
      openPdf(bytes, fileName);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  }

  return (
    <div className="pm">
      <ProjectHeader p={p} title="Photo gallery">
        <button className="btn primary" disabled={busy || !shown.length} onClick={report}>
          {busy ? 'Building…' : sel.size ? `Photo report (${sel.size})` : 'Photo report'}</button>
      </ProjectHeader>
      <p className="muted" style={{ maxWidth: 760 }}>
        Every quality control photo on this job: photos on QC records and on forms. Add photos on the record itself; this page finds them,
        takes you back to the record, and prints a photo report of whatever you have filtered or selected.
      </p>
      <div className="kpis" style={{ margin: "12px 0" }}>
        <Kpi label="Photos" value={String(all.length)} />
        <Kpi label="Records with photos" value={String(new Set(all.map((i) => i.recordId)).size)} />
        <Kpi label="Last 7 days" value={String(thisWeek)} />
      </div>
      <div className="card gal-filters">
        <label>Source<select value={mod} onChange={(e) => setMod(e.target.value)}><option value="">All</option>
          {sources.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="gal-q">Search<input value={q} placeholder="Caption, record, weld no, who took it" onChange={(e) => setQ(e.target.value)} /></label>
        <div className="gal-sel small">
          {shown.length} shown · {records} record{records === 1 ? '' : 's'}
          {' · '}<button className="link" onClick={() => setSel(new Set(shown.map((i) => i.key)))}>Select all shown</button>
          {sel.size > 0 && <> · <button className="link" onClick={() => setSel(new Set())}>Clear ({sel.size})</button></>}
        </div>
      </div>
      {err && <p className="error">{err}</p>}
      {items === null ? <p className="muted">Loading photos…</p> : !all.length ? (
        <div className="card"><p style={{ margin: 0 }}>No photos on this project yet. Open a QC record or a form and use <b>Take photo</b> or <b>Add photos</b>.</p></div>
      ) : !shown.length ? <div className="card"><p style={{ margin: 0 }}>No photos match the filter.</p></div> : days.map(([d, list]) => (
        <section key={d} className="gal-day">
          <h3>{fday(d)} <span className="muted small">{list.length}</span></h3>
          <div className="ph-grid">
            {list.map((i) => (
              <figure key={i.key} className={`ph-item gal-item${sel.has(i.key) ? ' gal-item--on' : ''}`}>
                <Thumb p={i} onOpen={() => setOpen(shown.indexOf(i))} />
                <label className="gal-check"><input type="checkbox" checked={sel.has(i.key)} onChange={() => toggle(i.key)} aria-label={`Select ${i.caption || i.name}`} /></label>
                <div className="gal-cap">{i.caption || i.name}</div>
                <Link className="small link" to={link(i)}>{i.where}</Link>
                <div className="small muted">{i.moduleName} · {new Date(i.when).toLocaleTimeString(undefined, { timeStyle: 'short' })}{i.by ? ` · ${i.by}` : ''}</div>
              </figure>
            ))}
          </div>
        </section>
      ))}
      {open !== null && shown[open] && <Viewer items={shown} at={open} onMove={setOpen} onClose={() => setOpen(null)} href={link(shown[open]!)} />}
    </div>
  );
}

function Viewer({ items, at, onMove, onClose, href }: { items: GalleryItem[]; at: number; onMove: (i: number) => void; onClose: () => void; href: string }) {
  const i = items[at]!;
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { setU(null); photoUrl(i.path).then(setU); }, [i.path]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && at < items.length - 1) onMove(at + 1);
      if (e.key === 'ArrowLeft' && at > 0) onMove(at - 1);
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [at, items.length, onClose, onMove]);
  return (
    <div className="ph-box" role="dialog" aria-label="Photo" onClick={onClose}>
      {u ? <img src={u} alt={i.caption || i.name} onClick={(e) => e.stopPropagation()} /> : <span style={{ color: '#fff' }}>Loading…</span>}
      <div className="ph-box__cap" onClick={(e) => e.stopPropagation()}>
        <button className="btn sm" disabled={at === 0} onClick={() => onMove(at - 1)}>‹ Prev</button>
        <span><b>{i.caption || i.name}</b> · {i.moduleName} · {i.where} · {new Date(i.when).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{i.by ? ` · ${i.by}` : ''}</span>
        <Link className="btn sm" to={href}>Open record</Link>
        <button className="btn sm" disabled={at === items.length - 1} onClick={() => onMove(at + 1)}>Next ›</button>
        <button className="btn sm" onClick={onClose}>Close</button>
      </div>
      <span className="small" style={{ color: '#cbd2e3' }}>{at + 1} of {items.length}</span>
    </div>
  );
}
