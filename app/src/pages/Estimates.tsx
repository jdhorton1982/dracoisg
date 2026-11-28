import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, money, type PmRecord, type Project } from '../lib/pm';
import { SCEN, calcEstimate, type EstLine, type Estimate } from '../lib/estimate';
import { Kpi, Modal, ProjectHeader, Status, canManage, canWrite } from '../components/PmParts';
import { estimateWorkbook, workbookName } from '../lib/estimateXlsx';
import { draftFromEstimate } from '../lib/proposal';
import type { DocColors } from '../lib/docColors';
import { loadProject } from '../lib/pm';
import { useAuth } from '../lib/auth';
import { EstimateImport } from './EstimateImport';
import { fileToDocumentControl, loadImports } from '../lib/estimateImport';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
interface EstRow { id: string; org_id: string; project_id: string | null; name: string; rev: string; status: string; base_bid: number | null; model: Estimate; updated_at?: string }
const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
const N = (v: unknown) => { const x = parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return isNaN(x) ? 0 : x; };
const STATUSES = ['Draft', 'In Review', 'Submitted', 'Won', 'Lost', 'Void'];

const DEFAULT_MARKUPS = [
  { name: 'Escalation to midpoint', cons: 0.04, base: 0.03, agg: 0.02, basis: '' },
  { name: 'Estimating contingency', cons: 0.05, base: 0.04, agg: 0.03, basis: '' },
  { name: 'Home office overhead', cons: 0.065, base: 0.05, agg: 0.035, basis: 'Adjust to company rate' },
  { name: 'Profit', cons: 0.15, base: 0.12, agg: 0.08, basis: 'Adjust to bid strategy' },
  { name: 'Insurance — GL & builder’s risk', cons: 0.016, base: 0.0125, agg: 0.009, basis: 'Verify with broker' },
  { name: 'Performance & payment bonds', cons: 0.014, base: 0.0105, agg: 0.007, basis: 'Verify with surety' },
  { name: 'Sales tax on materials', cons: 0.0825, base: 0.0825, agg: 0.0825, basis: '', on: 'materials' },
];
const blankEstimate = (name: string): Estimate => ({
  name, rev: '0', status: 'Draft', scenario: 'base', inputs: { gsf: 0, units: 0, subOHP: 0.15 }, markups: DEFAULT_MARKUPS,
  divisions: [{ div: '01', name: 'General Requirements' }, { div: '02', name: 'Existing Conditions / Sitework' }, { div: '03', name: 'Concrete' },
    { div: '05', name: 'Metals' }, { div: '09', name: 'Finishes / Coatings' }, { div: '26', name: 'Electrical' }, { div: '40', name: 'Process Piping & Equipment' }],
  lines: [], gc: { durationDays: 180, activeMonths: 6, lines: [] },
  labor: { burden: 0.32, perDiem: 0, productivity: 1, rates: [] }, alternates: [], assumptions: [] });

// ---------------------------------------------------------------- list
export function EstimatesList({ orgId, myRole, project }: { orgId: string; myRole: OrgRole | null; project?: Project }) {
  const nav = useNavigate();
  const [rows, setRows] = useState<EstRow[] | null>(null);
  const [projects, setProjects] = useState<{ id: string; number: string | null; name: string }[]>([]);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let q = supabase.from('estimates').select('id,org_id,project_id,name,rev,status,base_bid,model').eq('org_id', orgId);
    if (project) q = q.eq('project_id', project.id);
    q.then(({ data }) => setRows((data as EstRow[]) ?? []));
    supabase.from('projects').select('id,number,name').eq('org_id', orgId).then(({ data }) => setProjects((data as typeof projects) ?? []));
  }, [orgId, project]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Estimates are for managers and up.</p></div>;
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('');
    const f = new FormData(e.currentTarget); const name = String(f.get('name'));
    const { data, error } = await supabase.from('estimates').insert({ org_id: orgId, project_id: project?.id ?? (String(f.get('project')) || null),
      name, rev: '0', status: 'Draft', base_bid: 0, model: blankEstimate(name) }).select('id').single();
    if (error) { setErr(errorText(error)); return; }
    nav(`/org/${orgId}/projects/estimates/${(data as { id: string }).id}`);
  }
  const pname = (id: string | null) => { const p = projects.find((x) => x.id === id); return p ? `${p.number ?? ''} ${p.name}` : '—'; };
  const head = project
    ? <ProjectHeader p={project} title="Estimates"><button className="btn primary" onClick={() => setCreating(true)}>New estimate</button></ProjectHeader>
    : <header className="pm-head"><div><Link className="pm-crumb" to="..">Projects</Link><h1>Estimates</h1></div><button className="btn primary" onClick={() => setCreating(true)}>New estimate</button></header>;
  return (
    <div className="pm">
      {head}
      {!rows ? <p className="muted">Loading…</p> : rows.length === 0 ? <div className="card center"><p className="muted">No estimates yet.</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>Estimate</th>{!project && <th>Project</th>}<th>Rev</th><th className="num">Base bid</th><th className="num">Direct cost</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => { const c = calcEstimate(r.model); return (
            <tr key={r.id} onClick={() => nav(`/org/${orgId}/projects/estimates/${r.id}`)}>
              <td><strong>{r.name}</strong><div className="small muted">{r.model.lines?.length ?? 0} lines</div></td>
              {!project && <td>{pname(r.project_id)}</td>}<td className="mono">{r.rev}</td>
              <td className="num">{money(c.scenarios.base.bid)}</td><td className="num">{money(c.direct)}</td><td><Status s={r.status} /></td></tr>); })}</tbody>
        </table></div>)}
      {creating && (
        <Modal title="New estimate" onClose={() => setCreating(false)}>
          <form className="pm-form" onSubmit={create}>
            <label className="w8">Estimate name<input name="name" required defaultValue="Bid estimate" /></label>
            {!project && <label className="w4">Project<select name="project"><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}</select></label>}
            {err && <p className="error w12">{err}</p>}
            <div className="w12 row"><button className="btn primary">Create</button><button type="button" className="btn" onClick={() => setCreating(false)}>Cancel</button></div>
          </form>
        </Modal>)}
    </div>
  );
}

// ---------------------------------------------------------- estimate page
export function EstimatePage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const { eid = '' } = useParams();
  const [row, setRow] = useState<EstRow | null | undefined>(undefined);
  const [est, setEst] = useState<Estimate | null>(null);
  const [tab, setTab] = useState('summary');
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');
  const nav = useNavigate(); const { session } = useAuth();
  const load = useCallback(async () => {
    const { data } = await supabase.from('estimates').select('*').eq('id', eid).maybeSingle();
    setRow(data as EstRow | null); setEst((data as EstRow | null)?.model ?? null); setDirty(false);
  }, [eid]);
  useEffect(() => { load(); }, [load]);
  const c = useMemo(() => est ? calcEstimate(est) : null, [est]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Estimates are for managers and up.</p></div>;
  if (row === undefined) return <div className="pm muted">Loading…</div>;
  if (!row || !est || !c) return <div className="pm"><p className="error">Estimate not found.</p></div>;
  const upd = (patch: Partial<Estimate>) => { setEst({ ...est, ...patch }); setDirty(true); };
  const setLine = (id: string, k: keyof EstLine, v: string) => upd({ lines: est.lines.map((l) => l.id === id ? { ...l, [k]: v } : l) });
  async function save(status?: string) {
    setErr(''); setMsg('');
    const model = { ...est!, status: status ?? est!.status };
    const { error } = await supabase.from('estimates').update({ model, name: model.name, rev: String(model.rev ?? '0'),
      status: status ?? row!.status, base_bid: c!.scenarios.base.bid }).eq('id', row!.id);
    if (error) { setErr(errorText(error)); return; }
    let note = 'Saved.';
    // A bid that has just been won: its documents move into the project's Document Control.
    if (status === 'Won' && row!.status !== 'Won') {
      try {
        const docs = (await loadImports(row!.id)).filter((x) => (x.status === 'done' || x.status === 'uploaded') && !x.document_id && x.file_path);
        if (docs.length && !row!.project_id) note = 'Saved. Put this estimate on a project to send its bid documents to Document Control.';
        else if (docs.length) {
          setBusy('Sending the bid documents to Document Control…');
          const r = await fileToDocumentControl(row!.org_id, row!.project_id!, model.name, docs);
          note = `Saved. ${r.filed} bid document${r.filed === 1 ? '' : 's'} filed in Document Control.`;
          if (r.failed.length) setErr(`Could not file: ${r.failed.join(', ')}. Send them from the Import documents tab.`);
        }
      } catch (x) { setErr(`Saved, but the bid documents were not filed: ${errorText(x)}`); }
      setBusy('');
    }
    setMsg(note); load();
  }
  async function excel() {
    setBusy('Building the workbook…'); setErr('');
    try {
      const proj = row!.project_id ? await loadProject(row!.project_id) : null;
      const { data: org } = await supabase.from('organizations').select('name, doc_colors').eq('id', row!.org_id).single();
      const blob = await estimateWorkbook(est!, proj ?? { name: est!.name }, (org?.name as string) ?? '', org?.doc_colors as DocColors | null);
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = workbookName(proj?.number, est!); a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMsg(`Workbook ready: ${a.download}`);
    } catch (x) { setErr(errorText(x)); }
    setBusy('');
  }
  async function proposal() {
    if (!row!.project_id) { setErr('Put this estimate on a project first: a proposal belongs to a project.'); return; }
    if (dirty && !window.confirm('Draft the proposal from the last saved estimate? Unsaved changes are not included.')) return;
    setBusy('Drafting the proposal…'); setErr('');
    try {
      const proj = await loadProject(row!.project_id);
      if (!proj) throw new Error('Project not found.');
      const { count } = await supabase.from('proposals').select('id', { count: 'exact', head: true }).eq('project_id', proj.id);
      const { data: me } = await supabase.from('profiles').select('full_name').eq('id', session?.user.id ?? '').maybeSingle();
      const d = draftFromEstimate(row!.model, proj, count ?? 0, (me?.full_name as string) || session?.user.email || '');
      const { data, error } = await supabase.from('proposals').insert({ org_id: row!.org_id, project_id: proj.id, estimate_id: row!.id, ...d }).select('id').single();
      if (error) throw error;
      nav(`/org/${orgId}/projects/${proj.id}/proposals/${(data as { id: string }).id}`);
    } catch (x) { setErr(errorText(x)); }
    setBusy('');
  }
  function addLine(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const div = String(f.get('div'));
    const n = est!.lines.filter((l) => l.div === div).length + 1;
    upd({ lines: [...est!.lines, { id: crypto.randomUUID(), item: `${div}-${String(n).padStart(3, '0')}`, div, pkg: '', desc: String(f.get('desc')),
      qty: N(f.get('qty')), unit: String(f.get('unit') || 'EA'), matUnit: N(f.get('mat')), mhUnit: N(f.get('mh')), craft: String(f.get('craft') || ''),
      equipUnit: 0, subUnit: N(f.get('sub')), perform: N(f.get('sub')) ? 'Sub' : 'Self' }] });
    e.currentTarget.reset();
  }
  const divName = (d: string) => est.divisions?.find((x) => x.div === d)?.name ?? '';
  const shown = c.lines.filter((l) => !q || `${l.item} ${l.desc} ${l.pkg}`.toLowerCase().includes(q.toLowerCase()));
  const crafts = (est.labor?.rates ?? []).filter((r: Any) => r.code && r.code !== 'Code');
  return (
    <div className="pm">
      <header className="pm-head">
        <div><Link className="pm-crumb" to={`/org/${orgId}/projects/estimates`}>Estimates</Link><h1>{est.name}</h1>
          <span className="small muted">Rev {est.rev} · {est.lines.length} lines{est.inputs?.gsf ? ` · ${Number(est.inputs.gsf).toLocaleString()} GSF` : ''}</span></div>
        <div className="row">
          <select value={row.status} onChange={(e) => save(e.target.value)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
          <button className="btn" onClick={excel} disabled={!!busy}>Excel workbook</button>
          <button className="btn" onClick={proposal} disabled={!!busy}>Draft proposal</button>
          <button className="btn primary" onClick={() => save()} disabled={!dirty}>Save</button>
        </div>
      </header>
      {busy && <p className="muted">{busy}</p>}{msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      <div className="kpis">
        <Kpi label={`Bid (${SCEN.find((s) => s[0] === (est.scenario || 'base'))?.[1]})`} value={money(c.sel.bid)} sub={c.perGSF ? `${money(c.perGSF, 2)} / GSF` : `Markup ${money(c.sel.markup)}`} />
        <Kpi label="Direct cost" value={money(c.direct)} sub={`${Math.round(c.mh).toLocaleString()} man-hours`} />
        <Kpi label="General conditions" value={money(c.gcTotal)} sub={`${est.gc?.durationDays ?? 0} days`} />
        <Kpi label="Field cost" value={money(c.field)} sub={`× ${c.sel.multiplier.toFixed(4)} markup`} />
      </div>
      <div className="seg">{[['summary', 'Summary'], ['detail', 'Detail'], ['gc', 'General conditions'], ['markups', 'Markups'], ['alternates', 'Alternates'], ['import', 'Import documents']].map(([k, l]) =>
        <button key={k} aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === 'summary' && (
        <div className="pm-est-grid">
          <div className="pm-table card"><table>
            <thead><tr><th>Division</th><th className="num">Material</th><th className="num">Labor</th><th className="num">Equip.</th><th className="num">Sub</th><th className="num">Total</th><th className="num">MH</th></tr></thead>
            <tbody>{Object.entries(c.byDiv).sort().map(([d, v]) => (
              <tr key={d}><td><span className="mono">{d}</span> {divName(d)}</td><td className="num">{money(v.mat)}</td><td className="num">{money(v.lab)}</td>
                <td className="num">{money(v.eq)}</td><td className="num">{money(v.sub + v.ohp)}</td><td className="num"><b>{money(v.total)}</b></td><td className="num">{Math.round(v.mh).toLocaleString()}</td></tr>))}</tbody>
            <tfoot><tr><th>Direct cost</th><th className="num">{money(c.mat)}</th><th className="num">{money(c.lab)}</th><th className="num">{money(c.eq)}</th><th className="num">{money(c.sub)}</th><th className="num">{money(c.direct)}</th><th className="num">{Math.round(c.mh).toLocaleString()}</th></tr></tfoot>
          </table></div>
          <div className="card"><h3 style={{ marginTop: 0 }}>Bid build-up</h3>
            <table className="pm-est-scen"><thead><tr><th />{SCEN.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
              <tbody>
                <tr><td>Field cost (direct + GC)</td>{SCEN.map(([k]) => <td key={k} className="num">{money(c.field)}</td>)}</tr>
                {(est.markups ?? []).map((m: Any, i: number) => <tr key={i}><td>{m.name}</td>{SCEN.map(([k]) => <td key={k} className="num">{money(c.scenarios[k].steps[i]?.amt)}<div className="small muted">{pct(N(m[k]), 2)}</div></td>)}</tr>)}
              </tbody>
              <tfoot><tr><th>Bid</th>{SCEN.map(([k]) => <th key={k} className="num">{money(c.scenarios[k].bid)}</th>)}</tr></tfoot></table>
            <label className="small" style={{ marginTop: 12 }}>Scenario used for the bid
              <select value={est.scenario || 'base'} onChange={(e) => upd({ scenario: e.target.value })}>{SCEN.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          </div>
        </div>)}

      {tab === 'detail' && <>
        <div className="pm-toolbar"><input type="search" placeholder="Search lines…" value={q} onChange={(e) => setQ(e.target.value)} /><span className="small muted">{shown.length} of {c.lines.length}</span></div>
        <div className="pm-table card"><table className="pm-est-lines">
          <thead><tr><th>Item</th><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Mat / unit</th><th className="num">MH / unit</th><th>Craft</th><th className="num">Equip / unit</th><th className="num">Sub / unit</th><th className="num">Total</th></tr></thead>
          <tbody>{shown.slice(0, 400).map((l) => (
            <tr key={l.id}><td className="mono">{l.item}</td><td>{l.desc}<div className="small muted">{l.pkg}</div></td>
              {(['qty'] as const).map((k) => <td key={k} className="num"><input className="pm-hr pm-hr--w" value={String(est.lines.find((x) => x.id === l.id)?.[k] ?? '')} onChange={(e) => setLine(l.id, k, e.target.value)} /></td>)}
              <td>{l.unit}</td>
              {(['matUnit', 'mhUnit'] as const).map((k) => <td key={k} className="num"><input className="pm-hr pm-hr--w" value={String(est.lines.find((x) => x.id === l.id)?.[k] ?? '')} onChange={(e) => setLine(l.id, k, e.target.value)} /></td>)}
              <td className="mono">{l.craft}</td>
              {(['equipUnit', 'subUnit'] as const).map((k) => <td key={k} className="num"><input className="pm-hr pm-hr--w" value={String(est.lines.find((x) => x.id === l.id)?.[k] ?? '')} onChange={(e) => setLine(l.id, k, e.target.value)} /></td>)}
              <td className="num"><b>{money(l.total)}</b></td></tr>))}</tbody>
        </table>
          <form className="pm-form pm-addline" onSubmit={addLine}>
            <label className="w2">Division<select name="div">{est.divisions.map((d) => <option key={d.div} value={d.div}>{d.div} {d.name}</option>)}</select></label>
            <label className="w4">Description<input name="desc" required /></label>
            <label className="w1">Qty<input name="qty" inputMode="decimal" /></label><label className="w1">Unit<input name="unit" defaultValue="EA" /></label>
            <label className="w1">Mat / unit<input name="mat" inputMode="decimal" /></label><label className="w1">MH / unit<input name="mh" inputMode="decimal" /></label>
            <label className="w1">Craft<select name="craft"><option value="" />{crafts.map((r: Any) => <option key={r.code}>{r.code}</option>)}</select></label>
            <label className="w1">Sub / unit<input name="sub" inputMode="decimal" /></label>
            <div className="w12"><button className="btn">Add line</button></div>
          </form>
        </div></>}

      {tab === 'import' && <EstimateImport row={row} est={est} apply={upd} />}

      {tab === 'gc' && (
        <div className="pm-table card">
          <div className="pm-form pm-addline">
            <label className="w3">Duration (days)<input value={String(est.gc?.durationDays ?? '')} onChange={(e) => upd({ gc: { ...est.gc, durationDays: N(e.target.value) } })} /></label>
            <label className="w3">Active months<input value={String(est.gc?.activeMonths ?? '')} onChange={(e) => upd({ gc: { ...est.gc, activeMonths: N(e.target.value) } })} /></label>
          </div>
          <table><thead><tr><th>Category</th><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate</th><th className="num">Extended</th></tr></thead>
            <tbody>{c.gcLines.map((g: Any, i: number) => (
              <tr key={i}><td>{g.cat}</td><td>{g.desc}<div className="small muted">{g.basis}</div></td>
                <td className="num">{g.qty === 'DUR' || g.qty === 'ACT' ? <span title={g.qty === 'DUR' ? 'Duration in months' : 'Active months'}>{g.q.toFixed(2)}</span>
                  : <input className="pm-hr" value={String(est.gc.lines[i].qty)} onChange={(e) => upd({ gc: { ...est.gc, lines: est.gc.lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x) } })} />}</td>
                <td>{g.unit}</td>
                <td className="num"><input className="pm-hr pm-hr--w" value={String(est.gc.lines[i].rate)} onChange={(e) => upd({ gc: { ...est.gc, lines: est.gc.lines.map((x, j) => j === i ? { ...x, rate: e.target.value } : x) } })} /></td>
                <td className="num">{money(g.ext)}</td></tr>))}</tbody>
            <tfoot><tr><th colSpan={5}>General conditions</th><th className="num">{money(c.gcTotal)}</th></tr></tfoot></table>
          <div className="pm-addline"><button className="btn" onClick={() => upd({ gc: { ...est.gc, lines: [...(est.gc?.lines ?? []), { cat: 'Staff', desc: 'New item', qty: 'DUR', unit: 'MO', rate: 0, basis: '' }] } })}>Add GC line</button></div>
        </div>)}

      {tab === 'markups' && (
        <div className="pm-table card"><table>
          <thead><tr><th>Markup</th>{SCEN.map(([k, l]) => <th key={k} className="num">{l}</th>)}<th>Applies to</th><th>Basis</th></tr></thead>
          <tbody>{(est.markups ?? []).map((m: Any, i: number) => (
            <tr key={i}><td>{m.name}</td>
              {SCEN.map(([k]) => <td key={k} className="num"><input className="pm-hr" value={String(+(N(m[k]) * 100).toFixed(3))} onChange={(e) => upd({ markups: est.markups.map((x, j) => j === i ? { ...x, [k]: N(e.target.value) / 100 } : x) })} />%</td>)}
              <td className="small">{m.on === 'materials' ? 'Materials' : 'Running total'}</td><td className="small muted">{m.basis}</td></tr>))}</tbody>
        </table></div>)}

      {tab === 'alternates' && (
        c.alternates.length === 0 ? <div className="card center"><p className="muted">No alternates on this estimate.</p></div> : (
          <div className="pm-table card"><table>
            <thead><tr><th>CLIN</th><th>Alternate</th><th className="num">Net direct</th><th className="num">Credit at bid markup</th></tr></thead>
            <tbody>{c.alternates.map((a: Any) => <tr key={a.clin}><td className="mono">{a.clin}</td><td>{a.desc}<div className="small muted">{a.items.length} items</div></td><td className="num">{money(a.net)}</td><td className="num"><b>{money(a.credit)}</b></td></tr>)}</tbody>
          </table></div>))}
    </div>
  );
}

// ------------------------------------------------------------ bid package
const BP_STATUS = ['Not Started', 'In Progress', 'Complete', 'N/A'];
interface BidPkg { id: string; org_id: string; project_id: string; market: string | null; items: Any[]; data: Any }

export function BidPackagePage({ p, myRole }: { p: Project; recs: PmRecord[]; myRole: OrgRole | null }) {
  const [bp, setBp] = useState<BidPkg | null | undefined>(undefined);
  const [items, setItems] = useState<Any[]>([]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [estBid, setEstBid] = useState<number | null>(null);
  useEffect(() => {
    supabase.from('estimates').select('base_bid,model').eq('project_id', p.id).then(({ data }) => {
      const e = (data ?? [])[0] as { base_bid: number | null; model: Estimate } | undefined;
      setEstBid(e ? calcEstimate(e.model).sel.bid : null);
    });
  }, [p.id]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('bid_packages').select('*').eq('project_id', p.id).maybeSingle();
    setBp(data as BidPkg | null); setItems((data as BidPkg | null)?.items ?? []); setDirty(false);
  }, [p.id]);
  useEffect(() => { load(); }, [load]);
  if (bp === undefined) return <div className="pm muted">Loading…</div>;
  const bid = (p.details as Any)?.bid ?? {};
  async function start() {
    const std = ['Bid form / price schedule — signed', 'Bid bond (5–10%) or certified check', 'Acknowledgment of all addenda',
      'Representations and certifications (SAM.gov current)', 'Insurance certificate (GL, auto, workers’ comp)', 'Safety record — EMR, OSHA 300 logs',
      'Past performance / references', 'Key personnel résumés', 'Subcontractor and supplier list', 'Schedule / work plan',
      'Quality control plan', 'Site visit attended', 'Questions / RFIs submitted by deadline', 'Bid delivered (method, time)'];
    const { error } = await supabase.from('bid_packages').insert({ org_id: p.org_id, project_id: p.id, market: p.project_type,
      items: std.map((item, i) => ({ id: `bpi${i}`, item, source: '', found: '', status: 'Not Started', responsible: p.details?.pm ?? '', due: bid.dueDate ?? '' })), data: {} });
    if (error) setErr(errorText(error)); else load();
  }
  async function save() {
    setErr(''); setMsg('');
    const { error } = await supabase.from('bid_packages').update({ items }).eq('id', bp!.id);
    if (error) setErr(errorText(error)); else { setMsg('Saved.'); load(); }
  }
  const set = (i: number, k: string, v: string) => { setItems(items.map((x, j) => j === i ? { ...x, [k]: v } : x)); setDirty(true); };
  const done = items.filter((x) => ['Complete', 'N/A'].includes(x.status)).length;
  const late = items.filter((x) => !['Complete', 'N/A'].includes(x.status) && x.due && x.due < new Date().toISOString().slice(0, 10)).length;
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Bid Package">
        {bp && canWrite(myRole) && <button className="btn primary" onClick={save} disabled={!dirty}>Save</button>}
      </ProjectHeader>
      {msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      <div className="kpis">
        <Kpi label="Bid due" value={bid.dueDate ? fdate(bid.dueDate) : '—'} sub={bid.dueTime ? `at ${bid.dueTime}` : (p.details?.solicitation ?? '')} />
        <Kpi label="Checklist" value={`${done} / ${items.length}`} sub={late ? `${late} past due` : 'Items complete'} warn={late > 0} />
        <Kpi label="Bid amount" value={money(N(bid.bidAmount) || estBid)} sub={!N(bid.bidAmount) && estBid ? 'From the estimate' : bid.goNoGo ? `Go / no-go: ${bid.goNoGo}` : ''} />
      </div>
      {!bp ? (
        <div className="card center"><p className="muted">No bid package yet.</p>{canWrite(myRole) && <button className="btn primary" onClick={start}>Start with the standard checklist</button>}</div>
      ) : (
        <div className="pm-table card"><table>
          <thead><tr><th>Requirement</th><th>Source</th><th>Responsible</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>{items.map((x, i) => (
            <tr key={x.id ?? i} className={!['Complete', 'N/A'].includes(x.status) && x.due && x.due < new Date().toISOString().slice(0, 10) ? 'late' : ''}>
              <td>{canWrite(myRole) && !x.source && !x.found ? <input className="pm-cell pm-cell--item" value={x.item ?? ''} onChange={(e) => set(i, 'item', e.target.value)} /> : x.item}{x.found && <div className="small muted">{x.found}</div>}</td><td className="small">{x.source}</td>
              <td><input className="pm-cell pm-cell--l" value={x.responsible ?? ''} onChange={(e) => set(i, 'responsible', e.target.value)} disabled={!canWrite(myRole)} /></td>
              <td><input type="date" className="pm-cell pm-cell--l" value={x.due ?? ''} onChange={(e) => set(i, 'due', e.target.value)} disabled={!canWrite(myRole)} /></td>
              <td><select value={x.status} onChange={(e) => set(i, 'status', e.target.value)} disabled={!canWrite(myRole)}>{BP_STATUS.map((s) => <option key={s}>{s}</option>)}</select></td>
            </tr>))}</tbody>
        </table>
          {canWrite(myRole) && <div className="pm-addline"><button className="btn" onClick={() => { setItems([...items, { id: crypto.randomUUID(), item: 'New requirement', source: '', status: 'Not Started', responsible: '', due: bid.dueDate ?? '' }]); setDirty(true); }}>Add requirement</button></div>}
        </div>)}
    </div>
  );
}
