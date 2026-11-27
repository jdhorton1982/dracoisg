// Piping Drawings module: the IsoSketch drawing program, unchanged, running
// inside Draco. The program is served from /apps/piping/ (copied by
// scripts/sync-isosketch.mjs) and opened in a frame on Draco's own site;
// this screen owns the list of drawings, saving to Draco and issuing a PDF
// into the project's documents.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorText, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useOrg } from '../lib/org';
import { nextRevisionLabel, uploadRevision } from '../lib/docs';
import { download } from '../lib/exports';
import { Modal } from '../components/PmParts';

interface IsoRow {
  id: string; org_id: string; project_id: string | null; name: string; line_number: string | null; doc?: unknown;
  document_id: string | null; issued_revision: string | null; issued_at: string | null; updated_at: string; updated_by: string | null;
}
interface Proj { id: string; name: string; number: string | null; client: string | null }
interface EngineHost { loadDoc: (json: unknown) => unknown; getDoc: () => IsoDoc; isEmpty: () => boolean; setMeta: (m: Record<string, string>) => void }
interface EngineApp { pdfBlob: (idxs: number[], opts?: { doc?: unknown }) => Promise<Blob> }
interface Callout { sheet: number; kind: string; text?: string; text2?: string; stencil?: string; filled?: boolean; date?: string; nde?: string; result?: string;
  desc?: string; by?: string; remark?: string; bolts?: string; torqueSpec?: string; torque?: string; wrench?: string; rating?: string; sz?: string; jt?: string; field?: boolean; why?: string }
interface EngineApi { host: EngineHost; app: EngineApp; theme?: () => void; register?: (doc?: unknown) => { all: Callout[] } | null }

/** The drawing's weld / material / flange callouts in the shape save_iso_register takes. */
function registerRows(api: EngineApi, doc: unknown) {
  const reg = api.register?.(doc); if (!reg) return null;
  const k = (c: Callout) => (c.kind === 'weld' ? 'weld' : c.kind === 'flange' ? 'flange' : 'material');
  return reg.all.map((c) => ({ sheet: c.sheet, kind: k(c), mark: c.text ?? '', heat_no: c.text2 ?? '', size: c.sz, joint: c.jt, field: !!c.field, location: c.why,
    stencil: c.stencil, weld_date: c.date, nde: c.nde, result: c.result, description: c.desc, rating: c.rating, bolts: c.bolts,
    torque_spec: c.torqueSpec, torque: c.torque, wrench: c.wrench, done_by: c.by, remark: c.remark, complete: !!c.filled }));
}
interface IsoDoc { meta?: { lineNo?: string; drawingNo?: string; rev?: string; project?: string; client?: string }; [k: string]: unknown }
declare global { interface Window { dracoIso?: { ready: (api: EngineApi) => void; changed: () => void; save: (asNew: boolean) => void } } }

const LIST_COLS = 'id, org_id, project_id, name, line_number, document_id, issued_revision, issued_at, updated_at, updated_by';
const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'drawing';

export default function PipingDrawings() {
  const { current } = useOrg(); const { session } = useAuth();
  const orgId = current?.org_id ?? '', canWriteOrg = !!current && current.role !== 'viewer';
  const [params, setParams] = useSearchParams();
  const open = params.get('d');
  const [rows, setRows] = useState<IsoRow[]>([]); const [projects, setProjects] = useState<Proj[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [counts, setCounts] = useState<Record<string, { weld: number; material: number; flange: number }>>({});
  const [q, setQ] = useState(''); const [proj, setProj] = useState('');
  const [err, setErr] = useState(''); const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!orgId) return;
    const [d, p, n] = await Promise.all([
      supabase.from('iso_drawings').select(LIST_COLS).eq('org_id', orgId).order('updated_at', { ascending: false }),
      supabase.from('projects').select('id, name, number, client').eq('org_id', orgId).order('name'),
      supabase.rpc('org_member_names', { p_org: orgId }),
    ]);
    if (d.error) setErr(errorText(d.error)); else setRows(d.data as IsoRow[]);
    setProjects((p.data as Proj[]) ?? []);
    const c = await supabase.from('iso_callouts').select('drawing_id, kind').eq('org_id', orgId);
    const by: Record<string, { weld: number; material: number; flange: number }> = {};
    for (const r of (c.data as { drawing_id: string; kind: 'weld' | 'material' | 'flange' }[] | null) ?? []) { (by[r.drawing_id] ??= { weld: 0, material: 0, flange: 0 })[r.kind]++; }
    setCounts(by);
    setNames(new Map(((n.data as { user_id: string; name: string }[]) ?? []).map((x) => [x.user_id, x.name])));
  }, [orgId]);
  useEffect(() => { load(); }, [load]);

  const pName = (id: string | null) => { const p = projects.find((x) => x.id === id); return p ? (p.number ? `${p.number} · ${p.name}` : p.name) : 'Company'; };
  const list = rows.filter((r) => (!proj || (proj === 'company' ? !r.project_id : r.project_id === proj))
    && (!q || `${r.name} ${r.line_number ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  async function remove(r: IsoRow) {
    if (!window.confirm(`Delete ${r.name}? An issued PDF stays in the project's documents.`)) return;
    const { error, count } = await supabase.from('iso_drawings').delete({ count: 'exact' }).eq('id', r.id);
    if (error || !count) setErr(error ? errorText(error) : 'Only the person who made it or a manager can delete this drawing.'); else load();
  }

  if (open) return <Editor key={open} id={open === 'new' ? null : open} orgId={orgId} userId={session?.user.id ?? ''} projects={projects}
    newProject={params.get('p')} newName={params.get('n')} pName={pName}
    onClose={() => { setParams({}); load(); }} onSaved={(id) => setParams({ d: id }, { replace: true })} />;

  return (
    <div className="pm-page">
      <header className="pm-head">
        <div><span className="pm-crumb">{current?.org_name}</span><h1>Piping Drawings</h1>
          <p className="muted small">Isometrics and piping drawings. Save them here, then issue a PDF revision into the project's documents.</p></div>
        {canWriteOrg && <button className="btn primary" onClick={() => setCreating(true)}>New drawing</button>}
      </header>
      {err && <p className="error">{err}</p>}
      <div className="row" style={{ gap: 8, margin: '8px 0' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or line number" aria-label="Search drawings" />
        <select value={proj} onChange={(e) => setProj(e.target.value)} aria-label="Project">
          <option value="">All projects</option><option value="company">Company (no project)</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.number ? `${p.number} · ` : ''}{p.name}</option>)}</select>
      </div>
      <div className="pm-table card"><table>
        <thead><tr><th>Drawing</th><th>Line no.</th><th>Project</th><th>Welds · Heats · Flanges</th><th>Issued</th><th>Last saved</th><th /></tr></thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id}>
              <td><button className="linklike" onClick={() => setParams({ d: r.id })}><b>{r.name}</b></button></td>
              <td>{r.line_number ?? ''}</td><td>{pName(r.project_id)}</td>
              <td className="small">{counts[r.id] ? `${counts[r.id].weld} · ${counts[r.id].material} · ${counts[r.id].flange}` : <span className="muted">—</span>}</td>
              <td>{r.issued_revision ? `Rev ${r.issued_revision} · ${new Date(r.issued_at!).toLocaleDateString()}` : <span className="muted">Not issued</span>}</td>
              <td className="small">{new Date(r.updated_at).toLocaleString()}<br /><span className="muted">{names.get(r.updated_by ?? '') ?? ''}</span></td>
              <td className="row"><button className="btn sm" onClick={() => setParams({ d: r.id })}>Open</button>
                <button className="btn sm danger" onClick={() => remove(r)}>Delete</button></td>
            </tr>))}
          {!list.length && <tr><td colSpan={7} className="muted">{rows.length ? 'No drawings match.' : 'No drawings yet. Press New drawing to start one.'}</td></tr>}
        </tbody></table></div>
      {creating && <NewBox projects={projects} onClose={() => setCreating(false)}
        onGo={(name, p) => { setCreating(false); setParams({ d: 'new', n: name, ...(p ? { p } : {}) }); }} />}
    </div>
  );
}

function NewBox({ projects, onClose, onGo }: { projects: Proj[]; onClose: () => void; onGo: (name: string, project: string) => void }) {
  const [name, setName] = useState(''); const [p, setP] = useState(projects[0]?.id ?? '');
  return (
    <Modal title="New drawing" onClose={onClose}>
      <form className="pm-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onGo(name.trim(), p); }}>
        <label className="w12">Drawing name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder='e.g. 6"-P-1021 Pump suction' /></label>
        <label className="w12">Project<select value={p} onChange={(e) => setP(e.target.value)}>
          <option value="">Company (no project)</option>{projects.map((x) => <option key={x.id} value={x.id}>{x.number ? `${x.number} · ` : ''}{x.name}</option>)}</select></label>
        <div className="w12 row"><button className="btn primary">Start drawing</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function Editor({ id, orgId, projects, newProject, newName, pName, onClose, onSaved }: {
  id: string | null; orgId: string; userId: string; projects: Proj[]; newProject: string | null; newName: string | null;
  pName: (id: string | null) => string; onClose: () => void; onSaved: (id: string) => void;
}) {
  const [row, setRow] = useState<IsoRow | null>(null);
  const [name, setName] = useState(newName ?? ''); const [projectId, setProjectId] = useState<string | null>(newProject || null);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [issuing, setIssuing] = useState(false);
  const engine = useRef<EngineApi | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // "Unsaved" = differs from what was last opened or saved. The engine's change
  // notice is debounced and can land just after a save, so compare, don't trust it.
  const baseline = useRef<string | null>(null);
  const snap = () => { try { return JSON.stringify(engine.current?.host.getDoc() ?? null); } catch { return null; } };
  const markClean = () => { baseline.current = snap(); setDirty(false); };
  const state = useRef({ row, name, projectId }); state.current = { row, name, projectId };
  const proj = useMemo(() => projects.find((p) => p.id === projectId) ?? null, [projects, projectId]);

  // The saved drawing, loaded before the program asks for it.
  const docRef = useRef<unknown>(undefined);
  useEffect(() => {
    if (!id) { docRef.current = null; return; }
    supabase.from('iso_drawings').select('*').eq('id', id).single().then(({ data, error }) => {
      if (error) { setErr(errorText(error)); return; }
      const r = data as IsoRow; setRow(r); setName(r.name); setProjectId(r.project_id); docRef.current = r.doc;
      if (engine.current) { engine.current.host.loadDoc(r.doc); markClean(); }
    });
  }, [id]);

  const save = useCallback(async (asNew: boolean) => {
    const e = engine.current; if (!e) return null;
    const { row: r, name: n, projectId: pid } = state.current;
    let nm = n.trim();
    if (asNew) { const v = window.prompt('Name for the copy', `${nm} (copy)`); if (!v?.trim()) return null; nm = v.trim(); }
    if (!nm) { setErr('Give the drawing a name first.'); return null; }
    const doc = e.host.getDoc();
    const body = { name: nm, project_id: pid, line_number: doc.meta?.lineNo || null, doc };
    setBusy('Saving…'); setErr('');
    const res = r && !asNew
      ? await supabase.from('iso_drawings').update(body).eq('id', r.id).select(LIST_COLS).single()
      : await supabase.from('iso_drawings').insert({ ...body, org_id: orgId }).select(LIST_COLS).single();
    setBusy('');
    if (res.error) { setErr(errorText(res.error)); return null; }
    const saved = res.data as IsoRow; setRow(saved); setName(saved.name); baseline.current = JSON.stringify(doc); setDirty(false);
    // Copy the welds, heat numbers and flanges out for the QC modules to match against.
    const rows = registerRows(e, doc);
    let regNote = '';
    if (rows) {
      const rg = await supabase.rpc('save_iso_register', { p_drawing: saved.id, p_rows: rows });
      if (rg.error) regNote = ' Weld / heat / flange register not updated.';
      else { const w = rows.filter((x) => x.kind === 'weld').length, m = rows.filter((x) => x.kind === 'material').length, f = rows.filter((x) => x.kind === 'flange').length;
        regNote = ` Register: ${w} weld${w === 1 ? '' : 's'}, ${m} material${m === 1 ? '' : 's'}, ${f} flange${f === 1 ? '' : 's'}.`; }
    }
    setMsg(`Saved ${new Date().toLocaleTimeString()}.${regNote}`);
    if (!r || asNew) onSaved(saved.id);
    return saved;
  }, [orgId, onSaved]);

  // The program in the frame finds this and calls back.
  useEffect(() => {
    window.dracoIso = {
      ready: (api) => {
        engine.current = api;
        if (docRef.current !== undefined) api.host.loadDoc(docRef.current);
        const { projectId: pid } = state.current; const p = projects.find((x) => x.id === pid);
        if (!docRef.current) api.host.setMeta({ project: p?.name ?? '', client: p?.client ?? '' });
        markClean();
      },
      changed: () => { const s0 = snap(); setDirty(baseline.current == null || s0 !== baseline.current); },
      save: (asNew) => { save(asNew); },
    };
    return () => { delete window.dracoIso; };
  }, [save, projects]);

  useEffect(() => {
    const k = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', k); return () => window.removeEventListener('beforeunload', k);
  }, [dirty]);

  // Browser full screen on top of the full-window layout.
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else shellRef.current?.requestFullscreen?.().catch(() => setMsg('Full screen is blocked by this browser.'));
  }
  function close() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); if (dirty && !window.confirm('Close without saving? Your changes are lost.')) return; onClose(); }

  function importFile(f: File) {
    const fr = new FileReader();
    fr.onload = () => {
      try { JSON.parse(String(fr.result)); } catch { setErr(`${f.name} is not an IsoSketch drawing (.hpiso).`); return; }
      engine.current?.host.loadDoc(String(fr.result)); baseline.current = null; setDirty(true);
      if (!state.current.name) setName(f.name.replace(/\.[^.]+$/, ''));
      setMsg(`Opened ${f.name}. Press Save to keep it in Draco.`);
    };
    fr.readAsText(f);
  }

  return (
    <div className="iso-editor" ref={shellRef}>
      <header className="iso-bar">
        <button className="btn sm" onClick={close}>‹ Drawings</button>
        <input className="iso-name" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} placeholder="Drawing name" aria-label="Drawing name" />
        <select value={projectId ?? ''} onChange={(e) => { setProjectId(e.target.value || null); setDirty(true); }} aria-label="Project">
          <option value="">Company (no project)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.number ? `${p.number} · ` : ''}{p.name}</option>)}</select>
        <span className={`small ${dirty ? 'iso-dirty' : 'muted'}`}>{busy || (dirty ? 'Unsaved changes' : msg || (row ? 'Saved' : 'New drawing'))}</span>
        <span className="iso-gap" />
        <button className="btn sm" onClick={toggleFull} title="Use the whole screen (Esc to leave)">{full ? 'Exit full screen' : 'Full screen'}</button>
        <button className="btn sm" onClick={() => fileRef.current?.click()} title="Open a .hpiso file from your computer">Open file</button>
        <button className="btn sm" onClick={() => { const e = engine.current; if (e) download(`${safeName(name)}.hpiso`, JSON.stringify(e.host.getDoc()), 'application/json'); }}>Download .hpiso</button>
        <button className="btn sm" onClick={() => save(true)} disabled={!row}>Save as copy</button>
        <button className="btn sm primary" onClick={() => save(false)}>Save</button>
        <button className="btn sm primary" onClick={() => setIssuing(true)} disabled={!projectId} title={projectId ? '' : 'Pick a project to issue into its documents'}>Issue to documents</button>
        <input ref={fileRef} type="file" accept=".hpiso,.json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
      </header>
      {err && <div className="vw-msg"><span className="error">{err} <button className="btn sm" onClick={() => setErr('')}>✕</button></span></div>}
      <iframe className="iso-frame" title="Piping drawing" src="/apps/piping/index.html" />
      {issuing && engine.current && <IssueBox name={name} proj={proj} row={row} pName={pName} engine={engine.current} orgId={orgId}
        onClose={() => setIssuing(false)} save={() => save(false)}
        onDone={(r, m) => { setIssuing(false); setRow(r); setMsg(m); }} onErr={(m) => { setIssuing(false); setErr(m); }} />}
    </div>
  );
}

function IssueBox({ name, proj, row, engine, orgId, pName, save, onClose, onDone, onErr }: {
  name: string; proj: Proj | null; row: IsoRow | null; engine: EngineApi; orgId: string; pName: (id: string | null) => string;
  save: () => Promise<IsoRow | null>; onClose: () => void; onDone: (r: IsoRow, m: string) => void; onErr: (m: string) => void;
}) {
  const meta = engine.host.getDoc().meta ?? {};
  const [rev, setRev] = useState(row?.issued_revision ? nextRevisionLabel(row.issued_revision) : (meta.rev || '0'));
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); if (!rev.trim() || !proj) return;
    setBusy(true);
    try {
      // Put the revision on the title block, save, then print the sheets to PDF.
      engine.host.setMeta({ rev: rev.trim() });
      const saved = await save(); if (!saved) { setBusy(false); return; }
      const doc = engine.host.getDoc();
      const blob = await engine.app.pdfBlob([], { doc });
      const docNo = doc.meta?.drawingNo || doc.meta?.lineNo || '';
      const r = await uploadRevision({ orgId, projectId: proj.id, documentId: saved.document_id, file: new Blob([blob], { type: 'application/pdf' }),
        fileName: `${safeName(docNo || name)}_rev${safeName(rev.trim())}.pdf`, title: name, revision: rev.trim(),
        note: note.trim() || `Issued from Piping Drawings`, docNumber: docNo, docType: 'drawing', discipline: 'piping', moduleKey: 'piping_drawings' });
      const up = await supabase.from('iso_drawings').update({ document_id: r.document_id, issued_revision: rev.trim(), issued_at: new Date().toISOString() })
        .eq('id', saved.id).select(LIST_COLS).single();
      if (up.error) throw up.error;
      onDone(up.data as IsoRow, `Rev ${rev.trim()} issued to ${pName(proj.id)} documents.`);
    } catch (x) { onErr(errorText(x)); }
  }
  return (
    <Modal title="Issue to documents" onClose={onClose}>
      <form className="pm-form" onSubmit={go}>
        <p className="small w12">Saves the drawing, prints every sheet to PDF and files it in <b>{proj ? pName(proj.id) : ''}</b> documents{row?.document_id ? ' as a new revision of the same document' : ' as a new drawing'}.</p>
        <label className="w4">Revision<input value={rev} onChange={(e) => setRev(e.target.value)} /></label>
        <label className="w8">Change note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Issued for construction" /></label>
        <div className="w12 row"><button className="btn primary" disabled={busy}>{busy ? 'Issuing…' : 'Issue'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}
