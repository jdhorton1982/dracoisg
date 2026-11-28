// A QC module (Welding QC, Electrical QC...) on Draco's data, laid out from its
// source app's own tab list: groups and tabs down the side, each tab a table with
// the app's columns, an add/edit form built from them, files, CSV, search — and
// for welds, heat numbers and flanges, the match to the Piping Drawings register.
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorText, supabase } from '../lib/supabase';
import { Photos } from '../components/Photos';
import { asPhotos } from '../lib/photos';
import { openPdf, qcLogPdf, qcRecordPdf } from '../lib/recordPdf';
import { uploadRevision } from '../lib/docs';
import { useOrg } from '../lib/org';
import { useAuth } from '../lib/auth';
import { download } from '../lib/exports';
import { Modal } from '../components/PmParts';
import {
  ISO_MATCH, QC_MODULES, specialTab, display, formGroups, optionsFor, recordTitle, tableCols, toCsv, uploadQcFile,
  type QcCol, type QcConfig, type QcFile, type QcRecord, type QcTab,
} from '../lib/qc';

interface Proj { id: string; name: string; number: string | null }
interface IsoHit { drawing_id: string; kind: string; mark: string; heat_no: string | null; sheet: number; project_id: string | null; name: string; line_number: string | null }
const LAST = (m: string) => `draco-qc-project:${m}`;

export default function QcModule({ moduleKey }: { moduleKey: string }) {
  const { current } = useOrg(); const { session } = useAuth();
  const orgId = current?.org_id ?? '', role = current?.role;
  const manager = role === 'owner' || role === 'admin' || role === 'manager';
  const meta = QC_MODULES[moduleKey];
  const [cfg, setCfg] = useState<QcConfig | null>(null);
  const [projects, setProjects] = useState<Proj[]>([]);
  const [params, setParams] = useSearchParams();
  const pid = params.get('p') ?? '';
  const tab = params.get('t') ?? (moduleKey === 'welding_qc' ? 'welds' : '');
  const [recs, setRecs] = useState<QcRecord[]>([]); const [isos, setIsos] = useState<IsoHit[]>([]);
  const [isoNames, setIsoNames] = useState<string[]>([]);
  const [q, setQ] = useState(''); const [editing, setEditing] = useState<QcRecord | 'new' | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [pdfBusy, setPdfBusy] = useState('');
  // The section list down the side can be put away so the open section has the whole screen. Remembered on this device.
  const [navHidden, setNavHidden] = useState(() => { try { return localStorage.getItem('draco.qcnav') === 'hidden'; } catch { return false; } });
  const toggleNav = () => setNavHidden((h) => { try { localStorage.setItem('draco.qcnav', h ? 'shown' : 'hidden'); } catch { /* lasts this visit */ } return !h; });
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => { if (orgId) supabase.rpc('org_member_names', { p_org: orgId }).then(({ data }) => setNames(new Map(((data ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name])))); }, [orgId]);

  useEffect(() => { meta?.load().then(setCfg); }, [meta]);
  useEffect(() => {
    if (!orgId) return;
    supabase.from('projects').select('id, name, number').eq('org_id', orgId).order('number', { ascending: false }).then(({ data }) => {
      const ps = (data as Proj[]) ?? []; setProjects(ps);
      if (!pid && ps.length) { let last = ''; try { last = localStorage.getItem(LAST(moduleKey)) ?? ''; } catch { /* ignore */ }
        const pick = ps.find((p) => p.id === last)?.id ?? ps[0].id; setParams({ p: pick, t: tab }, { replace: true }); }
    });
  }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    if (!pid) return;
    try { localStorage.setItem(LAST(moduleKey), pid); } catch { /* ignore */ }
    const [r, c, d] = await Promise.all([
      supabase.from('qc_records').select('*').eq('project_id', pid).eq('module', moduleKey).order('created_at').limit(10000),
      supabase.from('iso_callouts').select('drawing_id, kind, mark, heat_no, sheet, project_id, iso_drawings(name, line_number)').eq('org_id', orgId).limit(20000),
      supabase.from('iso_drawings').select('name, line_number').eq('project_id', pid),
    ]);
    if (r.error) setErr(errorText(r.error)); else setRecs(r.data as QcRecord[]);
    setIsos(((c.data ?? []) as unknown as (Omit<IsoHit, 'name' | 'line_number'> & { iso_drawings: { name: string; line_number: string | null } | null })[])
      .map((x) => ({ ...x, name: x.iso_drawings?.name ?? '', line_number: x.iso_drawings?.line_number ?? null })));
    setIsoNames(((d.data ?? []) as { name: string; line_number: string | null }[]).map((x) => x.line_number || x.name));
  }, [pid, moduleKey, orgId]);
  useEffect(() => { load(); }, [load]);

  // Opened from the photo gallery (?o=<record id>): open that record once it has loaded.
  const openId = params.get('o');
  useEffect(() => {
    if (!openId || !recs.length) return;
    const r = recs.find((x) => x.id === openId);
    if (r) { setEditing(r); const n = new URLSearchParams(params); n.delete('o'); setParams(n, { replace: true }); }
  }, [openId, recs]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs = cfg?.MODULE_CONFIG ?? {};
  // No tab picked (or one this module doesn't have): open the first record tab.
  useEffect(() => {
    if (!cfg || !pid || cfg.MODULE_CONFIG[tab] || specialTab(cfg, tab)) return;
    const first = cfg.TAB_GROUPS.flatMap((g) => g.tabs).find((k) => cfg.MODULE_CONFIG[k] && !cfg.MODULE_CONFIG[k].adminOnly);
    if (first) setParams({ p: pid, t: first }, { replace: true });
  }, [cfg, pid, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const t: QcTab | undefined = tabs[tab];
  const childOf = useMemo(() => { const m: Record<string, string> = {}; for (const [p, cs] of Object.entries(cfg?.NESTED_TABS ?? {})) for (const c of cs) m[c] = p; return m; }, [cfg]);
  const counts = useMemo(() => { const m: Record<string, number> = {}; for (const r of recs) m[r.tab] = (m[r.tab] ?? 0) + 1; return m; }, [recs]);
  const rows = recs.filter((r) => r.tab === tab && (!q || (t && t.cols.some((c) => display(c, r.data[c.key]).toLowerCase().includes(q.toLowerCase())))));
  const match = ISO_MATCH[tab];
  const hits = (r: QcRecord) => {
    if (!match) return [];
    const v = String(r.data[match.field] ?? '').trim().toLowerCase(); if (!v) return [];
    return isos.filter((h) => (match.kind === 'material' ? (h.heat_no ?? '').toLowerCase() === v : h.kind === match.kind && h.mark.toLowerCase() === v)
      && (!match.byProject || h.project_id === pid));
  };
  const extraOptions = { isometrics: isoNames };
  const go = (k: string) => { setParams({ p: pid, t: k }); setQ(''); };

  async function remove(r: QcRecord) {
    if (!t || !window.confirm(`Delete ${t.label.toLowerCase()} record ${recordTitle(t, r)}?`)) return;
    const { error, count } = await supabase.from('qc_records').delete({ count: 'exact' }).eq('id', r.id);
    if (error || !count) setErr(error ? errorText(error) : 'Only the person who added it or a manager can delete this record.'); else { setMsg('Deleted.'); load(); }
  }

  const projOf = () => { const pr = projects.find((x) => x.id === pid); return { number: pr?.number ?? null, name: pr?.name ?? '' }; };
  async function recPdf(r: QcRecord) {
    if (!t || !meta) return; setPdfBusy(r.id); setErr('');
    try { const out = await qcRecordPdf({ orgId, moduleName: meta.name, t, rec: r, project: projOf(), names, about: cfg?.TAB_DESCRIPTIONS[tab] }); openPdf(out.bytes, out.fileName); }
    catch (e) { setErr(errorText(e)); } finally { setPdfBusy(''); }
  }
  async function logPdf(list: QcRecord[]) {
    if (!t || !meta) return; setPdfBusy('log'); setErr('');
    try { const out = await qcLogPdf({ orgId, moduleName: meta.name, t, rows: list, project: projOf() }); openPdf(out.bytes, out.fileName); }
    catch (e) { setErr(errorText(e)); } finally { setPdfBusy(''); }
  }

  if (!meta) return <div className="pm"><p className="error">Unknown module.</p></div>;
  if (!cfg) return <div className="pm muted">Loading {meta.name}…</div>;
  const special = specialTab(cfg, tab);
  return (
    <div className="qc">
      <header className="pm-head">
        <div><span className="pm-crumb">{current?.org_name}</span><h1>{meta.name}</h1></div>
        <label className="qc-proj">Project
          <select value={pid} onChange={(e) => setParams({ p: e.target.value, t: tab })}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.number ? `${p.number} · ` : ''}{p.name}</option>)}</select></label>
      </header>
      {!projects.length && <div className="card"><p>Add a project first: QC records belong to a project.</p><Link className="btn primary" to={`/org/${orgId}/projects/new`}>New project</Link></div>}
      {pid && <div className={`qc-body ${navHidden ? 'qc-body--full' : ''}`}>
        <nav className="qc-nav" id="qc-nav" aria-label={`${meta.name} sections`} hidden={navHidden}>
          <button type="button" className="qc-navhide" onClick={toggleNav} aria-controls="qc-nav" aria-expanded="true">‹ Hide sections</button>
          {cfg.TAB_GROUPS.map((g) => (
            <div key={g.label} className="qc-group"><span className="qc-group__h">{g.label}</span>
              {g.tabs.filter((k) => tabs[k] || specialTab(cfg, k)).filter((k) => manager || !tabs[k]?.adminOnly).map((k) => (
                <div key={k}>
                  <button className={`qc-tab ${tab === k ? 'on' : ''}`} onClick={() => go(k)}>
                    <span>{tabs[k]?.label ?? specialTab(cfg, k)?.label ?? cfg.TAB_META[k]?.label}</span>{counts[k] ? <em>{counts[k]}</em> : null}</button>
                  {(cfg.NESTED_TABS[k] ?? []).filter((c) => tabs[c] && (manager || !tabs[c].adminOnly)).map((c) => (
                    <button key={c} className={`qc-tab qc-tab--sub ${tab === c ? 'on' : ''}`} onClick={() => go(c)}><span>{tabs[c].label}</span>{counts[c] ? <em>{counts[c]}</em> : null}</button>))}
                </div>))}
            </div>))}
        </nav>
        <main className="qc-main">
          {navHidden && (
            <div className="qc-navbar">
              <button type="button" className="btn sm" onClick={toggleNav} aria-controls="qc-nav" aria-expanded="false">☰ Sections</button>
              <select aria-label="Go to section" value={tab} onChange={(e) => go(e.target.value)}>
                {cfg.TAB_GROUPS.map((g) => { const ks = g.tabs.filter((k) => tabs[k] || specialTab(cfg, k)).filter((k) => manager || !tabs[k]?.adminOnly).flatMap((k) => [k, ...(cfg.NESTED_TABS[k] ?? []).filter((c) => tabs[c] && (manager || !tabs[c].adminOnly))]);
                  return ks.length ? <optgroup key={g.label} label={g.label}>{ks.map((k) => <option key={k} value={k}>{tabs[k]?.label ?? specialTab(cfg, k)?.label ?? cfg.TAB_META[k]?.label}{counts[k] ? ` (${counts[k]})` : ''}</option>)}</optgroup> : null; })}
              </select>
            </div>)}
          {special && !t && <SpecialTab k={tab} s={special} orgId={orgId} pid={pid} moduleKey={moduleKey} />}
          {t && <>
            <div className="row between qc-tabhead">
              <div><h2 className="pm-h2" style={{ margin: 0 }}>{childOf[tab] && <><button className="linklike muted" onClick={() => go(childOf[tab])}>{tabs[childOf[tab]]?.label}</button> › </>}{t.label}</h2>
                {cfg.TAB_DESCRIPTIONS[tab] && <p className="small muted" style={{ margin: '2px 0 0' }}>{cfg.TAB_DESCRIPTIONS[tab]}</p>}</div>
              <div className="row">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search this tab" />
                <button className="btn" onClick={() => download(`${meta.name.replace(/\s/g, '_')}_${t.label.replace(/[^\w]+/g, '_')}.csv`, toCsv(t, rows))} disabled={!rows.length}>CSV</button>
                <button className="btn" disabled={!rows.length || !!pdfBusy} onClick={() => logPdf(rows)}>{pdfBusy === 'log' ? 'Building…' : 'PDF log'}</button>
                <button className="btn primary" onClick={() => setEditing('new')}>Add</button>
              </div>
            </div>
            {err && <p className="error">{err} <button className="btn sm" onClick={() => setErr('')}>✕</button></p>}
            {msg && <p className="info">{msg} <button className="btn sm" onClick={() => setMsg('')}>✕</button></p>}
            <div className="pm-table card qc-table"><table>
              <thead><tr>{tableCols(t).map((c, i) => <Fragment key={c.key}><th>{c.label}</th>{i === 0 && match && <th>On an iso</th>}</Fragment>)}<th /></tr></thead>
              <tbody>
                {rows.map((r) => { const h = hits(r); return (
                  <tr key={r.id} onDoubleClick={() => setEditing(r)}>
                    {tableCols(t).map((c, i) => <Fragment key={c.key}>
                      <td>{i === 0 ? <button className="linklike" onClick={() => setEditing(r)}><b>{display(c, r.data[c.key]) || '—'}</b></button> : display(c, r.data[c.key])}</td>
                      {i === 0 && match && <td>{h.length ? <span className="pm-status pm-status--good" title={h.map((x) => `${x.name} sheet ${x.sheet}`).join('\n')}>{h[0].line_number || h[0].name}{h.length > 1 ? ` +${h.length - 1}` : ''}</span>
                        : String(r.data[match.field] ?? '').trim() ? <span className="pm-status pm-status--open">Not on an iso</span> : null}</td>}
                    </Fragment>)}
                    <td className="qc-actions">{asPhotos(r.data._photos).length > 0 && <span className="qc-ph" title="Photos">{asPhotos(r.data._photos).length} photo{asPhotos(r.data._photos).length === 1 ? '' : 's'}</span>}
                      <button className="btn sm" onClick={() => setEditing(r)}>Open</button>
                      <button className="btn sm" disabled={!!pdfBusy} onClick={() => recPdf(r)}>{pdfBusy === r.id ? '…' : 'PDF'}</button><button className="btn sm" onClick={() => remove(r)} aria-label="Delete">✕</button></td>
                  </tr>); })}
                {!rows.length && <tr><td colSpan={tableCols(t).length + 2} className="muted">{q ? 'Nothing matches.' : `No ${t.label.toLowerCase()} yet. Press Add.`}</td></tr>}
              </tbody></table></div>
            {match && <p className="small muted">“On an iso” matches the {t.cols.find((c) => c.key === match.field)?.label ?? match.field} against the {match.kind} callouts on saved Piping Drawings{match.byProject ? ' for this project' : ' across the company'}.</p>}
          </>}
        </main>
      </div>}
      {editing && t && <RecordForm cfg={cfg} t={t} tab={tab} rec={editing === 'new' ? null : editing} all={recs} extra={extraOptions}
        orgId={orgId} pid={pid} moduleKey={moduleKey} userId={session?.user.id ?? ''} userName={names.get(session?.user.id ?? '') ?? ''}
        moduleName={meta.name} project={projOf()} names={names} orgName={current?.org_name ?? ''} about={cfg.TAB_DESCRIPTIONS[tab]}
        onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); setMsg(m); load(); }} onRefresh={load} />}
    </div>
  );
}

function SpecialTab({ s, orgId, pid, moduleKey }: { k: string; s: { label: string; where: string }; orgId: string; pid: string; moduleKey: string }) {
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>{s.label}</h2>
      {s.where === 'project' && <p>Project details, team and access live on the project. <Link to={`/org/${orgId}/projects/${pid}`}>Open the project</Link></p>}
      {s.where === 'forms' && <p>Fillable, signable forms for this module are in Forms. <Link to={`/org/${orgId}/projects/${pid}/forms?m=${moduleKey}`}>Open Forms</Link></p>}
      {s.where === 'turnover' && <p>These records, their attached files and this module's signed forms compile into the project's turnover book. <Link to={`/org/${orgId}/projects/${pid}/turnover?m=${moduleKey}`}>Open turnover books</Link></p>}
      {s.where === 'drawings' && <p>One-lines, conduit isos and load calculations come with the Electrical Drawings module.</p>}
      {s.where === 'later' && <p className="muted">This screen is being moved over from the app.</p>}
    </div>
  );
}

function RecordForm({ cfg, t, tab, rec, all, extra, orgId, pid, moduleKey, userId, userName, moduleName, project, names, orgName, about, onClose, onSaved, onRefresh }: {
  cfg: QcConfig; t: QcTab; tab: string; rec: QcRecord | null; all: QcRecord[]; extra: Record<string, string[]>;
  orgId: string; pid: string; moduleKey: string; userId: string; userName: string; moduleName: string; project: { number: string | null; name: string };
  names: Map<string, string>; orgName: string; about?: string; onClose: () => void; onSaved: (m: string) => void; onRefresh: () => void;
}) {
  const [v, setV] = useState<Record<string, unknown>>(() => ({ ...(rec?.data ?? {}) }));
  const [id] = useState(() => rec?.id ?? crypto.randomUUID());
  const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const set = (k: string, x: unknown) => setV((o) => ({ ...o, [k]: x }));
  // Form view (the section's own sheet, typed on) or the plain field list. Shares the choice with Forms.
  const [view, setViewState] = useState<'sheet' | 'list'>(() => { try { const x = localStorage.getItem('draco.formview'); if (x === 'sheet' || x === 'list') return x; } catch { /* default below */ }
    return window.matchMedia('(max-width: 700px)').matches ? 'list' : 'sheet'; });
  const setView = (x: 'sheet' | 'list') => { setViewState(x); try { localStorage.setItem('draco.formview', x); } catch { /* lasts this visit */ } };

  async function addFiles(c: QcCol, files: FileList | null) {
    if (!files?.length) return;
    const list = Array.isArray(v[c.key]) ? [...(v[c.key] as QcFile[])] : v[c.key] ? [v[c.key] as QcFile] : [];
    for (const f of files) {
      if (f.size > 50 * 1048576) { setErr(`${f.name} is over 50 MB.`); continue; }
      setBusy(`Uploading ${f.name}…`);
      try { list.push(await uploadQcFile({ org_id: orgId, project_id: pid, id }, f)); } catch (x) { setErr(errorText(x)); }
    }
    setBusy(''); set(c.key, list);
  }
  async function openFile(f: QcFile) {
    const { data, error } = await supabase.storage.from('qc-files').createSignedUrl(f.path, 600);
    if (error || !data) setErr(error ? errorText(error) : 'Could not open the file.'); else window.open(data.signedUrl, '_blank', 'noopener');
  }
  async function persist(): Promise<QcRecord | null> {
    setBusy('Saving…'); setErr('');
    const data = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null && !(Array.isArray(x) && !x.length)));
    const res = rec
      ? await supabase.from('qc_records').update({ data }).eq('id', rec.id).select().single()
      : await supabase.from('qc_records').insert({ id, org_id: orgId, project_id: pid, module: moduleKey, tab, data, created_by: userId }).select().single();
    setBusy('');
    if (res.error) { setErr(errorText(res.error)); return null; }
    onRefresh();
    return res.data as QcRecord;
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await persist(); if (!r) return;
    onSaved(`${t.label}: ${recordTitle(t, r)} ${rec ? 'saved' : 'added'}.`);
  }
  /** Save, then make the record's PDF: open it, or file it in the project's Documents. */
  async function pdf(file: boolean) {
    const r = await persist(); if (!r) return;
    setBusy('Building the PDF…');
    try {
      const out = await qcRecordPdf({ orgId, moduleName, t, rec: r, project, names, about });
      if (!file) { openPdf(out.bytes, out.fileName); setBusy(''); return; }
      setBusy('Saving to Documents…');
      await uploadRevision({ orgId, projectId: pid, file: new Blob([out.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), fileName: out.fileName,
        title: out.title, docType: 'report', moduleKey, note: `${moduleName} record report` });
      setBusy(''); onSaved(`${out.title} saved and filed in Documents.`);
    } catch (x) { setBusy(''); setErr(errorText(x)); }
  }

  const field = (c: QcCol) => {
    const val = v[c.key];
    const label = <span>{c.label}</span>;
    if (c.type === 'textarea') return <label key={c.key} className="w12">{label}<textarea rows={3} value={String(val ?? '')} readOnly={c.readonly} onChange={(e) => set(c.key, e.target.value)} /></label>;
    if (c.type === 'checkbox') return <label key={c.key} className="w4 vw-check"><input type="checkbox" checked={!!val} onChange={(e) => set(c.key, e.target.checked)} /> {c.label}</label>;
    if (c.type === 'select') {
      const opts = optionsFor(c, all, cfg, extra); const cur = String(val ?? '');
      return <label key={c.key} className="w4">{label}<select value={cur} disabled={c.readonly} onChange={(e) => set(c.key, e.target.value)}>
        {!opts.includes(cur) && <option value={cur}>{cur || '—'}</option>}{opts.map((o) => <option key={o} value={o}>{o || '—'}</option>)}</select></label>;
    }
    if (c.type === 'multiselect') {
      const opts = optionsFor(c, all, cfg, extra).filter(Boolean); const cur = Array.isArray(val) ? (val as string[]) : val ? [String(val)] : [];
      return <fieldset key={c.key} className="w12 qc-multi"><legend>{c.label}</legend>{opts.map((o) =>
        <label key={o} className="vw-check small"><input type="checkbox" checked={cur.includes(o)} onChange={(e) => set(c.key, e.target.checked ? [...cur, o] : cur.filter((x) => x !== o))} /> {o}</label>)}</fieldset>;
    }
    if (c.type === 'file') {
      const files = Array.isArray(val) ? (val as QcFile[]) : val ? [val as QcFile] : [];
      return <div key={c.key} className="w12 qc-files"><span>{c.label}</span>
        <ul>{files.map((f, i) => <li key={f.path}><button type="button" className="linklike" onClick={() => openFile(f)}>{f.name}</button>
          <button type="button" className="btn sm" onClick={() => set(c.key, files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>✕</button></li>)}</ul>
        <input type="file" multiple onChange={(e) => { addFiles(c, e.target.files); e.target.value = ''; }} aria-label={`Attach ${c.label}`} /></div>;
    }
    if (c.type === 'linkPicker') return <LinkPicker key={c.key} c={c} value={Array.isArray(val) ? (val as string[]) : []} all={all.filter((r) => r.id !== id)} cfg={cfg} onChange={(x) => set(c.key, x)} />;
    return <label key={c.key} className="w4">{label}<input type={c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text'} step={c.step}
      value={String(val ?? '')} readOnly={c.readonly} onChange={(e) => set(c.key, c.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)} /></label>;
  };

  // ---- Form view: this section's sheet, laid out like the printed forms, every line an input
  const OFF_SHEET = ['file', 'linkPicker'];
  const sheetCell = (c: QcCol) => {
    const val = v[c.key];
    if (c.type === 'textarea') return <label key={c.key} className="sh-cell sh-span"><span className="sh-lab">{c.label}</span>
      <textarea className="sh-area sh-area--in" rows={Math.max(3, String(val ?? '').split('\n').length + 1)} value={String(val ?? '')} readOnly={c.readonly} onChange={(e) => set(c.key, e.target.value)} /></label>;
    if (c.type === 'checkbox') { const on = !!val; return <div key={c.key} className="sh-cell sh-cell--tick"><button type="button" className={`sh-tick ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set(c.key, !on)}>
      <span className="sh-box" aria-hidden="true">{on ? '✕' : ''}</span>{c.label}</button></div>; }
    if (c.type === 'select' || c.type === 'multiselect') {
      const multi = c.type === 'multiselect';
      const opts = optionsFor(c, all, cfg, extra).filter(Boolean); const cur = multi ? (Array.isArray(val) ? (val as string[]) : val ? [String(val)] : []) : [String(val ?? '')].filter(Boolean);
      const short = !c.optionsFrom && opts.length > 0 && opts.length <= (multi ? 14 : 6) && opts.join('').length <= (multi ? 150 : 44);
      if (short && !c.readonly) return (
        <div key={c.key} className={`sh-cell ${multi || opts.join('').length > 22 ? 'sh-span' : ''}`} role="group" aria-label={c.label}><span className="sh-lab">{c.label}</span>
          <div className="sh-ticks">{opts.map((o) => { const on = cur.includes(o);
            return <button type="button" key={o} className={`sh-tick ${on ? 'on' : ''}`} aria-pressed={on}
              onClick={() => set(c.key, multi ? (on ? cur.filter((x) => x !== o) : [...cur, o]) : on ? '' : o)}><span className="sh-box" aria-hidden="true">{on ? '✕' : ''}</span>{o}</button>; })}
            {!multi && cur[0] && !opts.includes(cur[0]) && <span className="small">{cur[0]}</span>}</div></div>);
      if (multi) return <div key={c.key} className="sh-cell sh-span"><span className="sh-lab">{c.label}</span><div className="sh-off">{field(c)}</div></div>;
      const one = String(val ?? ''); const all2 = optionsFor(c, all, cfg, extra);
      return <label key={c.key} className="sh-cell"><span className="sh-lab">{c.label}</span><select className="sh-in" value={one} disabled={c.readonly} onChange={(e) => set(c.key, e.target.value)}>
        {!all2.includes(one) && <option value={one}>{one}</option>}{all2.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>;
    }
    return <label key={c.key} className="sh-cell"><span className="sh-lab">{c.label}</span><input className="sh-in" type={c.type === 'date' ? 'date' : 'text'} inputMode={c.type === 'number' ? 'decimal' : undefined}
      value={String(val ?? '')} readOnly={c.readonly} onChange={(e) => set(c.key, c.type === 'number' && e.target.value !== '' && !isNaN(Number(e.target.value)) && !/[.]$/.test(e.target.value) ? Number(e.target.value) : e.target.value)} /></label>;
  };
  const groups = formGroups(t);
  const offSheet = t.cols.filter((c) => OFF_SHEET.includes(c.type ?? ''));
  const sheet = (
    <div className="sh-desk w12">
      <article className="sh-paper" aria-label={t.label}>
        <header className="sh-head"><div><h2>{t.label}</h2>{about && <p>{about}</p>}</div><div className="sh-org"><b>{orgName || 'Draco'}</b><span>Document Control</span><span>{moduleName}</span></div></header>
        <div className="sh-id">
          <div><span className="sh-lab">Project</span><b>{`${project.number ?? ''} ${project.name}`.trim()}</b></div>
          <div><span className="sh-lab">Record</span><b>{rec ? recordTitle(t, { ...rec, data: v }) : 'New'}</b></div>
          <div><span className="sh-lab">Entered</span><b>{(rec?.created_at ?? new Date().toISOString()).slice(0, 10)}</b></div>
          <div><span className="sh-lab">By</span><b>{(rec ? names.get(rec.created_by ?? '') : userName) || ''}</b></div>
        </div>
        {groups.map((g, i) => { const cols = g.cols.filter((c) => !OFF_SHEET.includes(c.type ?? '')); if (!cols.length) return null;
          const grid = <div className="sh-auto">{cols.map(sheetCell)}</div>;
          return g.title ? <section className="sh-sec" key={i}><h3>{g.title}</h3><div className="sh-secbody">{grid}</div></section> : <div key={i} className="sh-free">{grid}</div>; })}
        <footer className="sh-foot"><span>{moduleName} | {t.label}</span><span>{`${project.number ?? ''}`}</span></footer>
      </article>
      {offSheet.length > 0 && <div className="card pm-form">{offSheet.map(field)}</div>}
    </div>);

  return (
    <Modal title={rec ? `${t.label}: ${recordTitle(t, rec)}` : `Add — ${t.label}`} onClose={onClose} wide>
      <div className="frm-view" role="group" aria-label="How to fill in this record">
        <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>Field list</button>
        <button type="button" aria-pressed={view === 'sheet'} onClick={() => setView('sheet')}>Form view</button>
      </div>
      <form className="pm-form" onSubmit={save}>
        {view === 'sheet' ? sheet : groups.map((g, i) => <div key={i} className="w12 qc-section">{g.title && <h4>{g.title}</h4>}<div className="pm-form">{g.cols.map(field)}</div></div>)}
        <div className="w12 qc-section"><Photos value={asPhotos(v._photos)} onChange={(x) => set('_photos', x)} orgId={orgId} projectId={pid} recordId={id} by={userName || undefined} /></div>
        {(busy || err) && <p className={`w12 ${err ? 'error' : 'muted'}`}>{err || busy}</p>}
        <div className="w12 row"><button className="btn primary" disabled={!!busy}>Save</button>
          <button type="button" className="btn" disabled={!!busy} onClick={() => pdf(false)}>Save &amp; view PDF</button>
          <button type="button" className="btn" disabled={!!busy} onClick={() => pdf(true)}>Save PDF to Documents</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function LinkPicker({ c, value, all, cfg, onChange }: { c: QcCol; value: string[]; all: QcRecord[]; cfg: QcConfig; onChange: (v: string[]) => void }) {
  const [q, setQ] = useState('');
  const label = (r: QcRecord) => { const t = cfg.MODULE_CONFIG[r.tab]; return t ? `${t.label}: ${recordTitle(t, r)}` : r.tab; };
  const shown = all.filter((r) => !q || label(r).toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  return (
    <fieldset className="w12 qc-multi"><legend>{c.label}</legend>
      {value.length > 0 && <p className="small">{value.map((id) => all.find((r) => r.id === id)).filter(Boolean).map((r) => label(r!)).join(' · ')}</p>}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find records to link" aria-label={`Find records for ${c.label}`} />
      <div className="qc-linklist">{shown.map((r) => <label key={r.id} className="vw-check small"><input type="checkbox" checked={value.includes(r.id)}
        onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} /> {label(r)}</label>)}</div>
    </fieldset>
  );
}
