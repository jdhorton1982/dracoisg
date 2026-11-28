// Quality Program: the company quality manual, each project's quality plan, and the
// inspection and test plans (ITPs) that tie every inspection to the form that proves it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Modal, Status } from '../components/PmParts';
import { useAuth } from '../lib/auth';
import { availableForms, type AvailableForm } from '../lib/forms';
import { useOrg } from '../lib/org';
import { openPdf } from '../lib/recordPdf';
import { ITP_TEMPLATES, POINTS, POINT_KEY, manualTemplate, planTemplate, type Point, type QSection } from '../lib/qualityTemplates';
import { errorText, supabase } from '../lib/supabase';
import { MOD_LABEL } from './Forms';

interface QDoc { id: string; org_id: string; project_id?: string; title: string; doc_no: string; revision: number; status: 'draft' | 'issued'; sections: QSection[]; issued_at: string | null; issued_by: string | null; updated_at: string }
interface QRev { id: string; revision: number; note: string | null; issued_by: string | null; issued_at: string }
interface Itp { id: string; org_id: string; project_id: string; module_key: string | null; number: string; title: string; revision: number; status: 'draft' | 'approved'; approved_at: string | null; approved_by: string | null }
interface ItpItem { id?: string; itp_id?: string; seq: number; activity: string; reference: string; acceptance: string; frequency: string; form_key: string | null; form_name: string | null;
  contractor_point: Point; client_point: Point; third_point: Point; required_count: number }
type Names = Map<string, string>;
const uid = () => Math.random().toString(36).slice(2, 10);
const day = (s: string | null) => (s ? s.slice(0, 10) : '');
const fileSafe = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');

export default function QualityProgram() {
  const { current } = useOrg(); const { session } = useAuth();
  const orgId = current?.org_id ?? '', orgName = current?.org_name ?? '', role = current?.role;
  const manager = role === 'owner' || role === 'admin' || role === 'manager';
  const canWrite = manager || role === 'inspector';
  const [qs, setQs] = useSearchParams();
  const view = qs.get('v') === 'projects' ? 'projects' : 'manual';
  const [names, setNames] = useState<Names>(new Map());
  useEffect(() => { if (orgId) supabase.rpc('org_member_names', { p_org: orgId }).then(({ data }) => setNames(new Map(((data ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name])))); }, [orgId]);
  void session;
  return (
    <div className="qc qp">
      <header className="pm-head">
        <div><span className="pm-crumb">{orgName}</span><h1>Quality Program</h1></div>
        <div className="frm-view" role="group" aria-label="Part of the quality program">
          <button type="button" aria-pressed={view === 'manual'} onClick={() => setQs({ v: 'manual' })}>Quality manual</button>
          <button type="button" aria-pressed={view === 'projects'} onClick={() => setQs({ v: 'projects', ...(qs.get('p') ? { p: qs.get('p')! } : {}) })}>Project plans &amp; ITPs</button>
        </div>
      </header>
      {view === 'manual'
        ? <ManualView orgId={orgId} orgName={orgName} canEdit={manager} names={names} />
        : <ProjectView orgId={orgId} orgName={orgName} canWrite={canWrite} canManage={manager} names={names} />}
    </div>
  );
}

// ---------- Company manual ----------
function ManualView({ orgId, orgName, canEdit, names }: { orgId: string; orgName: string; canEdit: boolean; names: Names }) {
  const [doc, setDoc] = useState<QDoc | null | undefined>(undefined);
  const [revs, setRevs] = useState<QRev[]>([]); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await supabase.from('quality_manuals').select('*').eq('org_id', orgId).maybeSingle();
    if (r.error) { setErr(errorText(r.error)); return; }
    setDoc((r.data as QDoc) ?? null);
    if (r.data) { const v = await supabase.from('quality_revisions').select('id, revision, note, issued_by, issued_at').eq('kind', 'manual').eq('source_id', (r.data as QDoc).id).order('revision', { ascending: false }); setRevs((v.data ?? []) as QRev[]); }
  }, [orgId]);
  useEffect(() => { if (orgId) load(); }, [orgId, load]);
  async function start(blank: boolean) {
    setBusy(true); setErr('');
    const r = await supabase.from('quality_manuals').insert({ org_id: orgId, title: 'Quality Manual', doc_no: 'QM-001', sections: blank ? [{ id: uid(), clause: '1', title: 'Scope', body: '' }] : manualTemplate(orgName) });
    setBusy(false); if (r.error) setErr(errorText(r.error)); else load();
  }
  if (doc === undefined) return <p className="muted">{err || 'Loading…'}</p>;
  if (!doc) return (
    <div className="card">
      <h2>Company quality manual</h2>
      <p className="muted">The manual states how {orgName || 'the company'} controls quality on every job. Start from Draco's draft, laid out to the ISO 9001:2015 clauses (4 Context through 10 Improvement) and worded for a construction contractor, then edit it to match how you work.</p>
      {err && <p className="error">{err}</p>}
      {canEdit ? <div className="pm-toolbar"><button className="btn primary" disabled={busy} onClick={() => start(false)}>Start from the ISO 9001 draft</button><button className="btn" disabled={busy} onClick={() => start(true)}>Start blank</button></div>
        : <p className="muted">An owner, admin or manager can start it.</p>}
    </div>);
  return <SectionDoc kind="manual" label="Quality Manual" table="quality_manuals" doc={doc} revs={revs} canEdit={canEdit} canIssue={canEdit} orgName={orgName} projectLabel={null} names={names} onChanged={load} />;
}

// ---------- Shared editor for the manual and a project plan ----------
function SectionDoc({ kind, label, table, doc, revs, canEdit, canIssue, orgName, projectLabel, names, onChanged }: {
  kind: 'manual' | 'plan'; label: 'Quality Manual' | 'Project Quality Plan'; table: 'quality_manuals' | 'quality_plans'; doc: QDoc; revs: QRev[]; canEdit: boolean; canIssue: boolean;
  orgName: string; projectLabel: string | null; names: Names; onChanged: () => void;
}) {
  const [title, setTitle] = useState(doc.title); const [docNo, setDocNo] = useState(doc.doc_no);
  const [secs, setSecs] = useState<QSection[]>(doc.sections); const [sel, setSel] = useState(doc.sections[0]?.id ?? '');
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [issuing, setIssuing] = useState(false); const [note, setNote] = useState('');
  useEffect(() => { setTitle(doc.title); setDocNo(doc.doc_no); setSecs(doc.sections); setDirty(false); setSel((s) => (doc.sections.some((x) => x.id === s) ? s : doc.sections[0]?.id ?? '')); }, [doc]);
  const cur = secs.find((s) => s.id === sel);
  const edit = (patch: Partial<QSection>) => { setSecs((l) => l.map((s) => (s.id === sel ? { ...s, ...patch } : s))); setDirty(true); };
  const move = (d: number) => { const i = secs.findIndex((s) => s.id === sel), j = i + d; if (i < 0 || j < 0 || j >= secs.length) return; const l = [...secs]; [l[i], l[j]] = [l[j]!, l[i]!]; setSecs(l); setDirty(true); };
  const add = () => { const s = { id: uid(), clause: '', title: 'New section', body: '' }; const i = secs.findIndex((x) => x.id === sel); const l = [...secs]; l.splice(i + 1, 0, s); setSecs(l); setSel(s.id); setDirty(true); };
  const del = () => { if (!cur || !window.confirm(`Remove section "${cur.clause} ${cur.title}"?`)) return; const i = secs.findIndex((s) => s.id === sel); const l = secs.filter((s) => s.id !== sel); setSecs(l); setSel(l[Math.max(0, i - 1)]?.id ?? ''); setDirty(true); };
  async function save(): Promise<boolean> {
    if (!title.trim()) { setErr('Give the document a title.'); return false; }
    setBusy('Saving…'); setErr(''); setMsg('');
    const r = await supabase.from(table).update({ title: title.trim(), doc_no: docNo.trim() || (kind === 'manual' ? 'QM-001' : 'PQP-001'), sections: secs }).eq('id', doc.id);
    setBusy(''); if (r.error) { setErr(errorText(r.error)); return false; }
    setDirty(false); setMsg('Saved.'); onChanged(); return true;
  }
  async function issue() {
    if (dirty && !(await save())) return;
    setBusy('Issuing…'); setErr('');
    const r = await supabase.rpc('issue_quality_doc', { p_kind: kind, p_id: doc.id, p_note: note || null });
    setBusy(''); if (r.error) { setErr(errorText(r.error)); return; }
    setIssuing(false); setNote(''); setMsg(`Issued as revision ${r.data}.`); onChanged();
  }
  async function pdf() {
    setBusy('Building the PDF…'); setErr('');
    try { const { qualityDocPdf } = await import('../lib/qualityPdf');
      const bytes = await qualityDocPdf({ kind: label, title, docNo, revision: doc.revision, status: dirty ? 'draft' : doc.status, issuedAt: doc.issued_at, orgName, projectLabel, sections: secs });
      openPdf(bytes, `${fileSafe(docNo)}-${fileSafe(title)}-Rev${doc.revision}.pdf`); } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }
  const draft = doc.status === 'draft' || dirty;
  return (
    <>
      <div className="card qp-docbar">
        <div className="qp-docid">
          <label>Title<input value={title} disabled={!canEdit} maxLength={200} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} /></label>
          <label>Document no.<input value={docNo} disabled={!canEdit} maxLength={40} onChange={(e) => { setDocNo(e.target.value); setDirty(true); }} /></label>
          <div className="qp-state"><span className="pm-crumb">Revision {doc.revision}</span><Status s={draft ? 'Draft' : 'Issued'} />
            <span className="small muted">{draft ? (revs.length ? 'Changed since the last issue' : 'Not issued yet') : `Issued ${day(doc.issued_at)}${names.get(doc.issued_by ?? '') ? ` by ${names.get(doc.issued_by ?? '')}` : ''}`}</span></div>
        </div>
        <div className="pm-toolbar">
          {canEdit && <button className="btn primary" disabled={!dirty || !!busy} onClick={save}>Save</button>}
          {canIssue && <button className="btn" disabled={!draft || !!busy} onClick={() => setIssuing(true)}>Issue revision</button>}
          <button className="btn" disabled={!!busy} onClick={pdf}>PDF</button>
          {busy && <span className="small muted">{busy}</span>}{msg && !busy && <span className="small muted">{msg}</span>}
        </div>
        {err && <p className="error">{err}</p>}
      </div>
      <div className="qp-doc">
        <nav className="qp-toc" aria-label="Sections">
          {secs.map((s) => <button key={s.id} type="button" className={`qc-tab ${s.id === sel ? 'active' : ''}`} onClick={() => setSel(s.id)}><span><b>{s.clause}</b> {s.title}</span></button>)}
          {canEdit && <button type="button" className="btn sm qp-add" onClick={add}>+ Add section</button>}
        </nav>
        <div className="card qp-sec">
          {cur ? <>
            <div className="qp-sechead">
              <label className="qp-clause">Clause<input value={cur.clause} disabled={!canEdit} maxLength={12} onChange={(e) => edit({ clause: e.target.value })} /></label>
              <label className="qp-title">Section title<input value={cur.title} disabled={!canEdit} maxLength={160} onChange={(e) => edit({ title: e.target.value })} /></label>
              {canEdit && <div className="pm-toolbar"><button type="button" className="btn sm" onClick={() => move(-1)} aria-label="Move section up">↑</button><button type="button" className="btn sm" onClick={() => move(1)} aria-label="Move section down">↓</button>
                <button type="button" className="btn sm danger" onClick={del}>Remove</button></div>}
            </div>
            <label>Text<textarea className="qp-body" value={cur.body} disabled={!canEdit} rows={Math.max(12, cur.body.split('\n').length + 3)} onChange={(e) => edit({ body: e.target.value })} /></label>
            {/\[[^\]]+\]/.test(cur.body) && <p className="small muted">Text in [square brackets] is a blank to fill in.</p>}
          </> : <p className="muted">No sections yet.</p>}
        </div>
      </div>
      {revs.length > 0 && <div className="card"><h3>Issued revisions</h3>
        <table className="qp-table"><thead><tr><th>Rev</th><th>Issued</th><th>By</th><th>What changed</th></tr></thead>
          <tbody>{revs.map((r) => <tr key={r.id}><td>{r.revision}</td><td>{day(r.issued_at)}</td><td>{names.get(r.issued_by ?? '') ?? ''}</td><td>{r.note ?? ''}</td></tr>)}</tbody></table></div>}
      {issuing && <Modal title={`Issue ${label.toLowerCase()}`} onClose={() => setIssuing(false)}>
        <p className="muted">Issuing freezes a copy as revision {revs.length ? doc.revision + 1 : 0}. You can keep editing afterwards; changes stay a draft until the next issue.</p>
        <label>What changed (optional)<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={revs.length ? 'e.g. Updated calibration intervals' : 'First issue'} /></label>
        <div className="pm-toolbar" style={{ marginTop: 12 }}><button className="btn primary" disabled={!!busy} onClick={issue}>Issue</button><button className="btn" onClick={() => setIssuing(false)}>Cancel</button></div>
      </Modal>}
    </>);
}

// ---------- Project plan and ITPs ----------
function ProjectView({ orgId, orgName, canWrite, canManage, names }: { orgId: string; orgName: string; canWrite: boolean; canManage: boolean; names: Names }) {
  const [qs, setQs] = useSearchParams();
  const [projects, setProjects] = useState<{ id: string; name: string; number: string | null }[] | null>(null);
  const pid = qs.get('p') ?? ''; const itpId = qs.get('itp') ?? '';
  const [part, setPart] = useState<'itps' | 'plan'>('itps');
  const [plan, setPlan] = useState<QDoc | null | undefined>(undefined); const [revs, setRevs] = useState<QRev[]>([]);
  const [itps, setItps] = useState<Itp[]>([]); const [items, setItems] = useState<ItpItem[]>([]); const [done, setDone] = useState<Map<string, { locked: number; open: number }>>(new Map());
  const [forms, setForms] = useState<AvailableForm[]>([]); const [err, setErr] = useState(''); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false);
  const go = (o: Record<string, string>) => setQs({ v: 'projects', ...(pid ? { p: pid } : {}), ...o });
  useEffect(() => { if (!orgId) return;
    supabase.from('projects').select('id, name, number').eq('org_id', orgId).order('number', { ascending: false }).then(({ data }) => { const l = (data ?? []) as { id: string; name: string; number: string | null }[]; setProjects(l); });
    availableForms(orgId).then(setForms).catch(() => setForms([])); }, [orgId]);
  useEffect(() => { if (projects && projects.length && !projects.some((x) => x.id === pid)) setQs({ v: 'projects', p: projects[0]!.id }, { replace: true }); }, [projects, pid, setQs]);
  const proj = projects?.find((x) => x.id === pid); const projLabel = proj ? `${proj.number ?? ''} ${proj.name}`.trim() : '';
  const load = useCallback(async () => {
    if (!pid) return; setErr('');
    const [pl, it, li, fr] = await Promise.all([
      supabase.from('quality_plans').select('*').eq('project_id', pid).maybeSingle(),
      supabase.from('quality_itps').select('*').eq('project_id', pid).order('number'),
      supabase.from('quality_itp_items').select('*').eq('project_id', pid).order('seq'),
      supabase.from('form_records').select('template_key, status').eq('project_id', pid)]);
    const e = pl.error ?? it.error ?? li.error; if (e) { setErr(errorText(e)); return; }
    setPlan((pl.data as QDoc) ?? null); setItps((it.data ?? []) as Itp[]); setItems((li.data ?? []) as ItpItem[]);
    const m = new Map<string, { locked: number; open: number }>();
    for (const r of (fr.data ?? []) as { template_key: string; status: string }[]) { if (r.status === 'void') continue; const x = m.get(r.template_key) ?? { locked: 0, open: 0 }; if (r.status === 'locked') x.locked++; else x.open++; m.set(r.template_key, x); }
    setDone(m);
    if (pl.data) { const v = await supabase.from('quality_revisions').select('id, revision, note, issued_by, issued_at').eq('kind', 'plan').eq('source_id', (pl.data as QDoc).id).order('revision', { ascending: false }); setRevs((v.data ?? []) as QRev[]); } else setRevs([]);
  }, [pid]);
  useEffect(() => { setPlan(undefined); load(); }, [load]);

  const progress = (list: ItpItem[]) => { let need = 0, got = 0; for (const l of list) if (l.form_key && l.required_count > 0) { need += l.required_count; got += Math.min(l.required_count, done.get(l.form_key)?.locked ?? 0); } return { need, got }; };
  async function startPlan() {
    setBusy(true); const r = await supabase.from('quality_plans').insert({ org_id: orgId, project_id: pid, title: `Project Quality Plan - ${proj?.name ?? ''}`.slice(0, 200), doc_no: `PQP-${proj?.number ?? '001'}`.slice(0, 40), sections: planTemplate(orgName, projLabel) });
    setBusy(false); if (r.error) setErr(errorText(r.error)); else load();
  }
  async function addItp(tplModule: string) {
    setBusy(true); setErr('');
    const tpl = ITP_TEMPLATES.find((t) => t.module === tplModule);
    const nums = itps.map((i) => Number(/(\d+)\s*$/.exec(i.number)?.[1] ?? 0)); const number = `ITP-${String(Math.max(0, ...nums) + 1).padStart(3, '0')}`;
    const r = await supabase.from('quality_itps').insert({ org_id: orgId, project_id: pid, module_key: tpl && tpl.module !== 'row_progress' ? tpl.module : null, number, title: tpl?.title ?? 'New inspection and test plan' }).select('id').single();
    if (r.error) { setBusy(false); setErr(errorText(r.error)); return; }
    if (tpl) { const rows = tpl.lines.map((l, i) => ({ itp_id: r.data.id, org_id: orgId, project_id: pid, seq: i + 1, activity: l.activity, reference: l.reference, acceptance: l.acceptance, frequency: l.frequency,
        form_key: l.form_key, form_name: l.form_key ? forms.find((f) => f.key === l.form_key)?.name ?? null : null, contractor_point: l.c, client_point: l.cl, third_point: l.tp, required_count: 1 }));
      const x = await supabase.from('quality_itp_items').insert(rows); if (x.error) setErr(errorText(x.error)); }
    setBusy(false); setAdding(false); await load(); go({ itp: r.data.id });
  }
  if (!projects) return <p className="muted">Loading…</p>;
  if (!projects.length) return <div className="card"><p className="muted">Create a project first; quality plans and ITPs belong to a project.</p></div>;
  const open = itps.find((i) => i.id === itpId);
  return (
    <>
      <div className="qp-projbar">
        <label className="qc-proj">Project<select value={pid} onChange={(e) => setQs({ v: 'projects', p: e.target.value })}>{projects.map((p) => <option key={p.id} value={p.id}>{p.number ? `${p.number} · ` : ''}{p.name}</option>)}</select></label>
        {!open && <div className="frm-view" role="group" aria-label="Plan or ITPs">
          <button type="button" aria-pressed={part === 'itps'} onClick={() => setPart('itps')}>Inspection &amp; test plans</button>
          <button type="button" aria-pressed={part === 'plan'} onClick={() => setPart('plan')}>Project quality plan</button></div>}
      </div>
      {err && <p className="error">{err}</p>}
      {open ? <ItpEditor key={open.id} itp={open} lines={items.filter((l) => l.itp_id === open.id)} forms={forms} done={done} canWrite={canWrite} canManage={canManage} orgName={orgName} projLabel={projLabel} names={names}
          onBack={() => go({})} onChanged={load} onDeleted={() => { go({}); load(); }} />
      : part === 'plan' ? (plan === undefined ? <p className="muted">Loading…</p>
        : plan ? <SectionDoc kind="plan" label="Project Quality Plan" table="quality_plans" doc={plan} revs={revs} canEdit={canWrite} canIssue={canManage} orgName={orgName} projectLabel={projLabel} names={names} onChanged={load} />
        : <div className="card"><h2>Project quality plan</h2><p className="muted">The plan applies the company manual to this project: who is responsible, which codes govern, notice periods for hold points, and what goes in the turnover package. Each section points back to its ISO 9001 clause.</p>
            {canWrite ? <button className="btn primary" disabled={busy} onClick={startPlan}>Start the plan from Draco's draft</button> : <p className="muted">You have read-only access to this project.</p>}</div>)
      : <div className="card">
          <div className="row between"><div><h2>Inspection and test plans</h2><p className="muted small">Each line names the form that proves the inspection. “Signed” counts that form's signed and locked records on this project.</p></div>
            {canWrite && <button className="btn primary" onClick={() => setAdding(true)}>Add ITP</button>}</div>
          {itps.length === 0 ? <p className="muted">No ITPs yet. Add one from a trade template and edit it to match the contract.</p>
          : <table className="qp-table"><thead><tr><th>No.</th><th>Title</th><th>Rev</th><th>Status</th><th>Lines</th><th>Records signed</th><th /></tr></thead>
              <tbody>{itps.map((i) => { const ls = items.filter((l) => l.itp_id === i.id); const pr = progress(ls); const pct = pr.need ? Math.round((pr.got / pr.need) * 100) : 0;
                return <tr key={i.id}><td>{i.number}</td><td><button className="link" onClick={() => go({ itp: i.id })}>{i.title}</button></td><td>{i.revision}</td><td><Status s={i.status === 'approved' ? 'Approved' : 'Draft'} /></td><td>{ls.length}</td>
                  <td>{pr.need ? <span className="qp-prog"><span className="qp-bar"><i style={{ width: `${pct}%` }} /></span>{pr.got} of {pr.need}</span> : <span className="muted">—</span>}</td>
                  <td><button className="btn sm" onClick={() => go({ itp: i.id })}>Open</button></td></tr>; })}</tbody></table>}
        </div>}
      {adding && <Modal title="Add an inspection and test plan" onClose={() => setAdding(false)}>
        <p className="muted">Pick the trade. The plan starts with that trade's usual inspections, each tied to its Draco form; you can change every line.</p>
        <div className="qp-tpls">{ITP_TEMPLATES.map((t) => <button key={t.module} type="button" className="frm-pick__item qp-tpl" disabled={busy} onClick={() => addItp(t.module)}>
          <b>{t.title}</b><span className="small muted">{MOD_LABEL[t.module] ?? t.module} · {t.lines.length} lines</span></button>)}
          <button type="button" className="frm-pick__item qp-tpl" disabled={busy} onClick={() => addItp('')}><b>Blank ITP</b><span className="small muted">No lines; add your own</span></button></div>
      </Modal>}
    </>);
}

function ItpEditor({ itp, lines, forms, done, canWrite, canManage, orgName, projLabel, names, onBack, onChanged, onDeleted }: {
  itp: Itp; lines: ItpItem[]; forms: AvailableForm[]; done: Map<string, { locked: number; open: number }>; canWrite: boolean; canManage: boolean; orgName: string; projLabel: string; names: Names;
  onBack: () => void; onChanged: () => Promise<void> | void; onDeleted: () => void;
}) {
  const [title, setTitle] = useState(itp.title); const [number, setNumber] = useState(itp.number);
  const [rows, setRows] = useState<(ItpItem & { k: string })[]>(() => lines.map((l) => ({ ...l, k: l.id ?? uid() })));
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  useEffect(() => { if (!dirty) setRows(lines.map((l) => ({ ...l, k: l.id ?? uid() }))); }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, patch: Partial<ItpItem>) => { setRows((l) => l.map((r) => (r.k === k ? { ...r, ...patch } : r))); setDirty(true); };
  const add = () => { setRows((l) => [...l, { k: uid(), seq: l.length + 1, activity: '', reference: '', acceptance: '', frequency: '', form_key: null, form_name: null, contractor_point: 'H', client_point: '', third_point: '', required_count: 1 }]); setDirty(true); };
  const move = (k: string, d: number) => setRows((l) => { const i = l.findIndex((r) => r.k === k), j = i + d; if (j < 0 || j >= l.length) return l; const n = [...l]; [n[i], n[j]] = [n[j]!, n[i]!]; setDirty(true); return n; });
  const byMod = useMemo(() => { const m = new Map<string, AvailableForm[]>(); for (const f of forms) { const g = f.source === 'creator' ? 'Your own forms' : MOD_LABEL[f.module ?? ''] ?? f.module ?? 'Other'; m.set(g, [...(m.get(g) ?? []), f]); } return [...m.entries()]; }, [forms]);
  async function save(): Promise<boolean> {
    if (!title.trim() || !number.trim()) { setErr('The ITP needs a number and a title.'); return false; }
    setBusy('Saving…'); setErr(''); setMsg('');
    const gone = lines.filter((l) => l.id && !rows.some((r) => r.id === l.id)).map((l) => l.id!);
    const pack = (r: ItpItem, i: number) => ({ seq: i + 1, activity: r.activity, reference: r.reference, acceptance: r.acceptance, frequency: r.frequency, form_key: r.form_key, form_name: r.form_name,
      contractor_point: r.contractor_point, client_point: r.client_point, third_point: r.third_point, required_count: Math.max(0, Math.round(Number(r.required_count) || 0)) });
    try {
      if (title.trim() !== itp.title || number.trim() !== itp.number) { const r = await supabase.from('quality_itps').update({ title: title.trim(), number: number.trim() }).eq('id', itp.id); if (r.error) throw r.error; }
      if (gone.length) { const r = await supabase.from('quality_itp_items').delete().in('id', gone); if (r.error) throw r.error; }
      const fresh = rows.map((r, i) => ({ r, i })).filter((x) => !x.r.id);
      if (fresh.length) { const r = await supabase.from('quality_itp_items').insert(fresh.map((x) => ({ itp_id: itp.id, org_id: itp.org_id, project_id: itp.project_id, ...pack(x.r, x.i) }))); if (r.error) throw r.error; }
      for (const [i, r] of rows.entries()) { if (!r.id) continue; const was = lines.find((l) => l.id === r.id); const now = pack(r, i);
        if (was && (Object.keys(now) as (keyof typeof now)[]).every((key) => (was as unknown as Record<string, unknown>)[key] === now[key])) continue;
        const u = await supabase.from('quality_itp_items').update(now).eq('id', r.id); if (u.error) throw u.error; }
    } catch (e) { setBusy(''); setErr(errorText(e)); return false; }
    setDirty(false); setBusy(''); setMsg('Saved.'); await onChanged(); return true;
  }
  async function approve() {
    if (dirty && !(await save())) return;
    setBusy('Approving…'); const r = await supabase.rpc('approve_quality_itp', { p_id: itp.id }); setBusy('');
    if (r.error) { setErr(errorText(r.error)); return; } setMsg(`Approved as revision ${r.data}.`); onChanged();
  }
  async function remove() {
    if (!window.confirm(`Delete ${itp.number} and all its lines? Records already filled in are not affected.`)) return;
    const r = await supabase.from('quality_itps').delete().eq('id', itp.id); if (r.error) setErr(errorText(r.error)); else onDeleted();
  }
  async function pdf(withProgress: boolean) {
    setBusy('Building the PDF…'); setErr('');
    try { const { itpPdf } = await import('../lib/qualityPdf');
      const bytes = await itpPdf({ number, title, revision: itp.revision, status: dirty ? 'draft' : itp.status, approvedAt: itp.approved_at, approvedBy: names.get(itp.approved_by ?? ''), orgName, projectLabel: projLabel, withProgress,
        lines: rows.map((r) => ({ ...r, done: r.form_key ? done.get(r.form_key)?.locked ?? 0 : 0 })) });
      openPdf(bytes, `${fileSafe(number)}-${fileSafe(title)}-Rev${itp.revision}.pdf`); } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }
  const draft = itp.status === 'draft' || dirty;
  const pts = (v: Point, on: (p: Point) => void, label: string) => <select aria-label={label} value={v} disabled={!canWrite} onChange={(e) => on(e.target.value as Point)}>{POINTS.map((p) => <option key={p.v} value={p.v}>{p.v || '—'}</option>)}</select>;
  return (
    <div className="card qp-itp">
      <div className="row between">
        <button className="btn sm" onClick={() => { if (!dirty || window.confirm('Leave without saving your changes?')) onBack(); }}>‹ All ITPs</button>
        <div className="qp-state"><span className="pm-crumb">Revision {itp.revision}</span><Status s={draft ? 'Draft' : 'Approved'} />
          {!draft && <span className="small muted">Approved {day(itp.approved_at)}{names.get(itp.approved_by ?? '') ? ` by ${names.get(itp.approved_by ?? '')}` : ''}</span>}</div>
      </div>
      <div className="qp-docid">
        <label>ITP no.<input value={number} disabled={!canWrite} maxLength={40} onChange={(e) => { setNumber(e.target.value); setDirty(true); }} /></label>
        <label>Title<input value={title} disabled={!canWrite} maxLength={200} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} /></label>
      </div>
      <div className="pm-toolbar">
        {canWrite && <button className="btn primary" disabled={!dirty || !!busy} onClick={save}>Save</button>}
        {canManage && <button className="btn" disabled={!draft || !!busy || !rows.length} onClick={approve}>Approve</button>}
        <button className="btn" disabled={!!busy} onClick={() => pdf(false)}>PDF</button>
        <button className="btn" disabled={!!busy} onClick={() => pdf(true)}>PDF with progress</button>
        <Link className="btn" to={`../../projects/${itp.project_id}/forms`} relative="path">Open project forms</Link>
        {canWrite && <button className="btn danger" disabled={!!busy} onClick={remove}>Delete ITP</button>}
        {busy && <span className="small muted">{busy}</span>}{msg && !busy && <span className="small muted">{msg}</span>}
      </div>
      {err && <p className="error">{err}</p>}
      <p className="small muted">{POINT_KEY}</p>
      <div className="qp-lines">
        <table className="qp-table">
          <thead><tr><th>No.</th><th>Activity / inspection</th><th>Reference</th><th>Acceptance criteria</th><th>Frequency</th><th>Record (form)</th><th title="Contractor">Contr.</th><th>Client</th><th title="Third party">3rd</th><th title="How many of this record the job needs">Qty</th><th>Signed</th>{canWrite && <th />}</tr></thead>
          <tbody>{rows.map((r, i) => { const d = r.form_key ? done.get(r.form_key) : undefined; const ok = !!r.form_key && r.required_count > 0 && (d?.locked ?? 0) >= r.required_count;
            return <tr key={r.k}>
              <td>{i + 1}</td>
              <td><textarea aria-label="Activity" rows={3} value={r.activity} disabled={!canWrite} maxLength={300} onChange={(e) => set(r.k, { activity: e.target.value })} /></td>
              <td><textarea aria-label="Reference" rows={3} value={r.reference} disabled={!canWrite} maxLength={300} onChange={(e) => set(r.k, { reference: e.target.value })} /></td>
              <td><textarea aria-label="Acceptance criteria" rows={3} value={r.acceptance} disabled={!canWrite} maxLength={600} onChange={(e) => set(r.k, { acceptance: e.target.value })} /></td>
              <td><textarea aria-label="Frequency" rows={3} value={r.frequency} disabled={!canWrite} maxLength={120} onChange={(e) => set(r.k, { frequency: e.target.value })} /></td>
              <td><select aria-label="Record form" value={r.form_key ?? ''} disabled={!canWrite} onChange={(e) => { const f = forms.find((x) => x.key === e.target.value); set(r.k, { form_key: f?.key ?? null, form_name: f?.name ?? null }); }}>
                <option value="">No form (record kept elsewhere)</option>
                {r.form_key && !forms.some((f) => f.key === r.form_key) && <option value={r.form_key}>{r.form_name ?? r.form_key}</option>}
                {byMod.map(([g, fs]) => <optgroup key={g} label={g}>{fs.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}</optgroup>)}</select></td>
              <td>{pts(r.contractor_point, (p) => set(r.k, { contractor_point: p }), 'Contractor point')}</td>
              <td>{pts(r.client_point, (p) => set(r.k, { client_point: p }), 'Client point')}</td>
              <td>{pts(r.third_point, (p) => set(r.k, { third_point: p }), 'Third-party point')}</td>
              <td><input aria-label="Quantity required" className="qp-qty" inputMode="numeric" value={r.required_count} disabled={!canWrite} onChange={(e) => set(r.k, { required_count: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></td>
              <td className={ok ? 'qp-ok' : ''}>{r.form_key ? <>{d?.locked ?? 0} / {r.required_count}{d?.open ? <span className="small muted"> · {d.open} open</span> : null}</> : <span className="muted">—</span>}</td>
              {canWrite && <td className="qp-rowbtns"><button type="button" className="btn sm" onClick={() => move(r.k, -1)} aria-label="Move line up">↑</button><button type="button" className="btn sm" onClick={() => move(r.k, 1)} aria-label="Move line down">↓</button>
                <button type="button" className="btn sm" onClick={() => { setRows((l) => l.filter((x) => x.k !== r.k)); setDirty(true); }} aria-label="Remove line">✕</button></td>}
            </tr>; })}</tbody>
        </table>
      </div>
      {canWrite && <button type="button" className="btn" onClick={add}>+ Add line</button>}
    </div>);
}
