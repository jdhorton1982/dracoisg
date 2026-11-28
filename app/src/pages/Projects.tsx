import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { errorText, functionsUrl, supabase, type OrgRole } from '../lib/supabase';
import {
  CLOSEOUT_TEMPLATE, LOGS, PHASES, PTYPES, addDays, contractDays, contractValue, fdate, fromForm, isLate,
  loadProject, logDef, money, nextNumber, payAppCalc, toForm,
  type Field, type LogDef, type PayApp, type PmRecord, type Project, type SovLine,
} from '../lib/pm';
import { Kpi, Modal, Phase, ProjectHeader, Status, canManage, canWrite } from '../components/PmParts';
import { CertPayrollList, CertPayrollPage, CrewPage, TimesheetPage, TimesheetsPage } from './Payroll';
import { BidPackagePage, EstimatePage, EstimatesList } from './Estimates';
import { download, iifInvoice } from '../lib/exports';
import { DocumentsPage } from './Documents';
import { FormsPage } from './Forms';
import { TurnoverBookPage, TurnoverList } from './Turnover';
import { GalleryPage } from './Gallery';
import { JobCostPage } from './JobCost';
import { SubcontractPage, SubcontractsPage } from './Subcontracts';
import { PurchasingPage } from './Purchasing';
import { SchedulePage } from './Schedule';
import { EquipmentPage } from './Equipment';
import { TrainingPage } from './Training';
import { BizDevPage } from './BizDev';
import { ProposalPage, ProposalsList } from './Proposals';
import { RecordFiles } from '../components/RecordFiles';
import { useAuth } from '../lib/auth';
import { Portfolio } from './Portfolio';
import { importBackup, readBackup, summarize, type BbSummary } from '../lib/bbImport';

const lower = (d: LogDef) => (d.one === 'RFI' ? 'RFI' : d.one.toLowerCase());

export function Projects({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  return (
    <Routes>
      <Route index element={<ProjectList orgId={orgId} orgName={orgName} myRole={myRole} />} />
      <Route path="new" element={<ProjectNew orgId={orgId} />} />
      <Route path="estimates" element={<EstimatesList orgId={orgId} myRole={myRole} />} />
      <Route path="estimates/:eid" element={<EstimatePage orgId={orgId} myRole={myRole} />} />
      <Route path="crew" element={<CrewPage orgId={orgId} myRole={myRole} />} />
      <Route path="training" element={<TrainingPage orgId={orgId} myRole={myRole} />} />
      <Route path="equipment" element={<EquipmentPage orgId={orgId} myRole={myRole} />} />
      <Route path="clients" element={<BizDevPage orgId={orgId} myRole={myRole} />} />
      <Route path="dashboard" element={<Portfolio orgId={orgId} orgName={orgName} myRole={myRole} />} />
      <Route path="import" element={<ImportPage orgId={orgId} myRole={myRole} />} />
      <Route path=":pid/*" element={<ProjectArea myRole={myRole} />} />
      <Route path="*" element={<Navigate to="." replace />} />
    </Routes>
  );
}

// ----------------------------------------------------------------- list
function ProjectList({ orgId, orgName, myRole }: { orgId: string; orgName: string; myRole: OrgRole | null }) {
  const [rows, setRows] = useState<Project[] | null>(null);
  const [phase, setPhase] = useState('');
  useEffect(() => {
    supabase.from('projects').select('id,org_id,name,number,client,location,phase,status,project_type,contract_amount,retainage_pct,duration_days,ntp_on,substantial_on,details')
      .eq('org_id', orgId).order('number', { ascending: false })
      .then(({ data }) => setRows((data as Project[]) ?? []));
  }, [orgId]);
  const shown = (rows ?? []).filter((p) => !phase || p.phase === phase);
  const pipeline = (rows ?? []).filter((p) => ['Lead', 'Bidding'].includes(p.phase));
  const active = (rows ?? []).filter((p) => ['Awarded', 'Active', 'Closeout'].includes(p.phase));
  return (
    <div className="pm">
      <header className="pm-head">
        <div><span className="pm-crumb">{orgName}</span><h1>Projects</h1></div>
        {canManage(myRole) && <div className="row"><Link className="btn" to="dashboard">Dashboard</Link><Link className="btn" to="estimates">Estimates</Link><Link className="btn" to="clients">Clients</Link><Link className="btn" to="crew">Crew</Link><Link className="btn" to="equipment">Equipment</Link><Link className="btn" to="import">Import from Black Bull</Link><Link className="btn primary" to="new">New project</Link></div>}
      </header>
      <div className="kpis">
        <Kpi label="Active jobs" value={String(active.length)} sub={money(active.reduce((s, p) => s + (Number(p.contract_amount) || 0), 0)) + ' under contract'} />
        <Kpi label="In the pipeline" value={String(pipeline.length)} sub="Leads and bids" />
        <Kpi label="All projects" value={String(rows?.length ?? '…')} sub="Every phase" />
      </div>
      <div className="pm-toolbar">
        <div className="seg" role="tablist">
          {['', ...PHASES.slice(0, 6)].map((p) => (
            <button key={p || 'all'} aria-selected={phase === p} onClick={() => setPhase(p)}>{p || 'All'}</button>))}
        </div>
      </div>
      {rows === null ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <div className="card center">
          <h2>No projects yet</h2>
          <p className="muted">Start a project to open its submittals, RFIs, change orders, daily reports, punch list, billing and closeout.</p>
          {canManage(myRole) && <Link className="btn primary" to="new">New project</Link>}
        </div>
      ) : (
        <div className="pm-table card">
          <table>
            <thead><tr><th>No.</th><th>Project</th><th>Client</th><th>Type</th><th>Phase</th><th className="num">Contract</th></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.number ?? '—'}</td>
                  <td><Link to={p.id}><strong>{p.name}</strong></Link><div className="small muted">{p.location}</div></td>
                  <td>{p.client ?? '—'}</td><td>{p.project_type ?? '—'}</td>
                  <td><Phase p={p.phase} /></td>
                  <td className="num">{money(p.contract_amount)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ProjectNew({ orgId }: { orgId: string }) {
  const nav = useNavigate();
  const [v, setV] = useState<Record<string, string>>({ phase: 'Active', project_type: 'Oil & Gas', retainage_pct: '10' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('create_project', {
      p_org: orgId, p_name: v.name, p_number: v.number || null, p_client: v.client || null,
      p_location: v.location || null, p_industry: null, p_starts: v.ntp_on || null });
    if (error) { setErr(errorText(error)); setBusy(false); return; }
    const id = (typeof data === 'string' ? data : (data as { id?: string })?.id) as string;
    const patch: Record<string, unknown> = { phase: v.phase, project_type: v.project_type,
      retainage_pct: (Number(v.retainage_pct) || 0) / 100 };
    if (v.contract_amount) patch.contract_amount = Number(v.contract_amount.replace(/[$,]/g, ''));
    if (v.duration_days) patch.duration_days = Number(v.duration_days);
    if (v.ntp_on) patch.ntp_on = v.ntp_on;
    const up = await supabase.rpc('update_project_pm', { p_project: id, p_patch: patch });
    if (up.error) { setErr(errorText(up.error)); setBusy(false); return; }
    nav(`../${id}`);
  }
  return (
    <div className="pm">
      <header className="pm-head"><div><Link className="pm-crumb" to="..">Projects</Link><h1>New project</h1></div></header>
      <form className="card pm-form" onSubmit={submit}>
        <label className="w8">Project name<input required minLength={2} value={v.name ?? ''} onChange={set('name')} placeholder="Sour gas plant, meter station and pipeline" /></label>
        <label className="w4">Project no.<input value={v.number ?? ''} onChange={set('number')} placeholder="24-018" /></label>
        <label className="w6">Client / owner<input value={v.client ?? ''} onChange={set('client')} /></label>
        <label className="w6">Location<input value={v.location ?? ''} onChange={set('location')} /></label>
        <label className="w3">Phase<select value={v.phase} onChange={set('phase')}>{PHASES.map((p) => <option key={p}>{p}</option>)}</select></label>
        <label className="w3">Type<select value={v.project_type} onChange={set('project_type')}>{PTYPES.map((p) => <option key={p}>{p}</option>)}</select></label>
        <label className="w3">Original contract amount<input inputMode="decimal" value={v.contract_amount ?? ''} onChange={set('contract_amount')} placeholder="$0" /></label>
        <label className="w3">Retainage %<input inputMode="decimal" value={v.retainage_pct} onChange={set('retainage_pct')} /></label>
        <label className="w3">Notice to proceed<input type="date" value={v.ntp_on ?? ''} onChange={set('ntp_on')} /></label>
        <label className="w3">Duration (days)<input inputMode="numeric" value={v.duration_days ?? ''} onChange={set('duration_days')} /></label>
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary" disabled={busy}>Create project</button><Link className="btn" to="..">Cancel</Link></div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- import
function ImportPage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const [backup, setBackup] = useState<Record<string, unknown> | null>(null);
  const [sum, setSum] = useState<BbSummary | null>(null);
  const [fileName, setFileName] = useState('');
  const [err, setErr] = useState('');
  const [lines, setLines] = useState<string[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [skipped, setSkipped] = useState<string[]>([]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Importing is for managers and up.</p></div>;
  async function pick(f: File | undefined) {
    setErr(''); setBackup(null); setSum(null); setLines([]); setState('idle');
    if (!f) return;
    setFileName(f.name);
    try { const d = readBackup(await f.text()); setBackup(d); setSum(summarize(d)); }
    catch (e) { setErr(e instanceof SyntaxError ? 'That file is not valid JSON.' : errorText(e)); }
  }
  async function run() {
    if (!backup) return;
    setState('running'); setErr(''); setLines([]);
    try {
      const r = await importBackup(orgId, backup, (m) => setLines((l) => [...l, m]));
      setSkipped(r.skipped); setState('done');
    } catch (e) { setErr(errorText(e)); setState('idle'); }
  }
  const C = sum?.counts ?? {};
  return (
    <div className="pm">
      <header className="pm-head"><div><Link className="pm-crumb" to="..">Projects</Link><h1>Import from Black Bull</h1></div></header>
      <div className="card stack">
        <p>In Black Bull, open <b>Company &amp; Users</b> and press <b>Back up to file</b>. Choose that file here. Draco reads its projects, logs, directory, billing, estimates, crew and timesheets and files them under this company.</p>
        <p className="small muted">Projects whose number is already in Draco are skipped, so running the import again won't make copies. Black Bull users are not imported: invite them under Members and they keep their roles (Administrator → Admin, Project Manager → Manager, Project Staff → Inspector, Read Only → Viewer). Attached files stay in Black Bull for now.</p>
        <label className="pm-file">Black Bull backup (.json)<input type="file" accept=".json,application/json" onChange={(e) => pick(e.target.files?.[0])} /></label>
        {err && <p className="error">{err}</p>}
      </div>
      {sum && (
        <div className="card stack">
          <h2 style={{ margin: 0 }}>{sum.company || 'Black Bull backup'}</h2>
          <span className="small muted">{fileName}</span>
          <div className="pm-import-counts">
            {[['Projects', C.projects], ['Directory', C.directory], ['Submittals', C.submittals], ['RFIs', C.rfis], ['Change orders', C.changes],
              ['Transmittals', C.transmittals], ['Daily reports', C.dailies], ['Deficiencies', C.deficiencies], ['Closeout items', C.closeout],
              ['SOV lines', C.sov], ['Pay apps', C.payapps], ['Estimates', C.estimates], ['Bid packages', C.bidpackages],
              ['Employees', C.employees], ['Timesheets', C.timesheets], ['Certified payrolls', C.certpayroll]].map(([l, n]) => (
              <div key={l as string}><b>{n as number}</b><span>{l as string}</span></div>))}
          </div>
          <table><thead><tr><th>No.</th><th>Project</th><th>Phase</th></tr></thead>
            <tbody>{sum.projects.map((p) => <tr key={p.number + p.name}><td className="mono">{p.number}</td><td>{p.name}</td><td><Phase p={p.phase || 'Active'} /></td></tr>)}</tbody></table>
          {sum.users.length > 0 && <p className="small muted">Users in the backup (invite them under Members): {sum.users.join(', ')}</p>}
          {state !== 'done' && <div className="row"><button className="btn primary" onClick={run} disabled={state === 'running'}>{state === 'running' ? 'Importing…' : `Import ${C.projects} projects`}</button></div>}
        </div>
      )}
      {lines.length > 0 && (
        <div className="card stack">
          <h3 style={{ margin: 0 }}>{state === 'done' ? 'Import complete' : 'Importing…'}</h3>
          <ul className="pm-import-log">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          {skipped.length > 0 && <p className="small muted">Already in Draco, skipped: {skipped.join(', ')}</p>}
          {state === 'done' && <Link className="btn primary" to="..">Open projects</Link>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ project area
interface Area { p: Project; recs: PmRecord[]; reload: () => Promise<void>; myRole: OrgRole | null }

function ProjectArea({ myRole: orgRole }: { myRole: OrgRole | null }) {
  const { pid = '' } = useParams();
  const [p, setP] = useState<Project | null | undefined>(undefined);
  const [recs, setRecs] = useState<PmRecord[]>([]);
  // Access on this project can differ from the company role (assigned by an admin, up to admin).
  const [myRole, setMyRole] = useState<OrgRole | null>(orgRole);
  const reload = useCallback(async () => {
    const [proj, r, role] = await Promise.all([loadProject(pid),
      supabase.from('pm_records').select('*').eq('project_id', pid).order('number'),
      supabase.rpc('my_project_role', { p_project: pid })]);
    setP(proj); setRecs((r.data as PmRecord[]) ?? []);
    if (!role.error) setMyRole((role.data as OrgRole | null) ?? null);
  }, [pid]);
  useEffect(() => { reload(); }, [reload]);
  if (p === undefined) return <div className="pm muted">Loading…</div>;
  if (p === null) return <div className="pm"><p className="error">This project isn't available.</p><Link to="..">Back to projects</Link></div>;
  const a: Area = { p, recs, reload, myRole };
  return (
    <Routes>
      <Route index element={<ProjectHome {...a} />} />
      <Route path="log/:kind" element={<LogPage {...a} />} />
      <Route path="sov" element={<SovPage {...a} />} />
      <Route path="payapps" element={<PayApps {...a} />} />
      <Route path="payapps/:aid" element={<PayAppPage {...a} />} />
      <Route path="edit" element={<ProjectEdit {...a} />} />
      <Route path="team" element={<TeamPage {...a} />} />
      <Route path="documents" element={<DocumentsPage p={p} myRole={myRole} />} />
      <Route path="forms" element={<FormsPage orgId={p.org_id} orgName={''} projectId={p.id} projectLabel={`${p.number ?? ''} ${p.name}`.trim()} myRole={myRole}
        header={<ProjectHeader p={p} title="Forms" />} />} />
      <Route path="turnover" element={<TurnoverList p={p} myRole={myRole} />} />
      <Route path="turnover/:bid" element={<TurnoverBookPage p={p} myRole={myRole} />} />
      <Route path="photos" element={<GalleryPage p={p} myRole={myRole} />} />
      <Route path="jobcost" element={<JobCostPage p={p} recs={recs} myRole={myRole} />} />
      <Route path="subcontracts" element={<SubcontractsPage p={p} myRole={myRole} />} />
      <Route path="subcontracts/:sid" element={<SubcontractPage p={p} myRole={myRole} />} />
      <Route path="purchasing" element={<PurchasingPage p={p} myRole={myRole} />} />
      <Route path="schedule" element={<SchedulePage p={p} myRole={myRole} />} />
      <Route path="timesheets" element={<TimesheetsPage {...a} />} />
      <Route path="timesheets/:tid" element={<TimesheetPage {...a} />} />
      <Route path="estimates" element={<EstimatesList orgId={p.org_id} myRole={myRole} project={p} />} />
      <Route path="bidpackage" element={<BidPackagePage {...a} />} />
      <Route path="proposals" element={<ProposalsList p={p} myRole={myRole} />} />
      <Route path="proposals/:prid" element={<ProposalPage p={p} myRole={myRole} />} />
      <Route path="certpayroll" element={<CertPayrollList {...a} />} />
      <Route path="certpayroll/:cid" element={<CertPayrollPage {...a} />} />
      <Route path="*" element={<Navigate to="." replace />} />
    </Routes>
  );
}

function ProjectHome({ p, recs, myRole }: Area) {
  const changes = recs.filter((r) => r.kind === 'change');
  const cv = contractValue(p, changes);
  const days = contractDays(p, changes);
  const finish = p.ntp_on && days ? addDays(p.ntp_on, days) : null;
  const pending = changes.filter((c) => ['Pending', 'Submitted'].includes(c.status)).reduce((s, c) => s + (Number(c.amount) || 0), 0);
  return (
    <div className="pm">
      <ProjectHeader p={p}>
        <Phase p={p.phase} />
        <Link className="btn" to="team">Team</Link>
        {canManage(myRole) && <Link className="btn" to="edit">Edit project</Link>}
      </ProjectHeader>
      <div className="kpis">
        <Kpi label="Contract value" value={money(cv)} sub={`Original ${money(p.contract_amount)} · executed changes ${money(cv - (Number(p.contract_amount) || 0))}`} />
        <Kpi label="Pending changes" value={money(pending)} sub={`${changes.filter((c) => ['Pending', 'Submitted'].includes(c.status)).length} open PCO / CO`} />
        <Kpi label="Completion" value={finish ? fdate(finish) : '—'} sub={p.ntp_on ? `NTP ${fdate(p.ntp_on)} · ${days} days` : 'Set NTP and duration'} />
      </div>
      <h2 className="pm-h2">Project logs</h2>
      <div className="pm-logs">
        {LOGS.map((d) => {
          const rows = recs.filter((r) => r.kind === d.kind);
          const open = rows.filter((r) => d.open.includes(r.status)).length;
          const late = rows.filter((r) => isLate(d, r)).length;
          return (
            <Link key={d.kind} to={`log/${d.kind}`} className="pm-log">
              <span className="pm-log__name">{d.label}</span>
              <span className="pm-log__count">{rows.length}</span>
              <span className="pm-log__meta">{open} open{late ? <b> · {late} late</b> : ''}</span>
            </Link>);
        })}
        <Link to="schedule" className="pm-log"><span className="pm-log__name">Schedule</span><span className="pm-log__meta">Activities, bar chart, look-ahead</span></Link>
        <Link to="purchasing" className="pm-log"><span className="pm-log__name">Purchasing &amp; Receiving</span><span className="pm-log__meta">Purchase orders, material received</span></Link>
        {canManage(myRole) && <>
          <Link to="jobcost" className="pm-log pm-log--money"><span className="pm-log__name">Job Cost</span><span className="pm-log__meta">Budget, committed, actual by cost code</span></Link>
          <Link to="subcontracts" className="pm-log pm-log--money"><span className="pm-log__name">Subcontracts</span><span className="pm-log__meta">Contracts, insurance, pay apps, lien waivers</span></Link>
        </>}
        <Link to="forms" className="pm-log"><span className="pm-log__name">Forms &amp; Safety</span><span className="pm-log__meta">JSA, permits, inspections, sign-off</span></Link>
        <Link to="documents" className="pm-log"><span className="pm-log__name">Documents</span><span className="pm-log__meta">Drawings, specs, revisions, markups</span></Link>
        <Link to="photos" className="pm-log"><span className="pm-log__name">Photo Gallery</span><span className="pm-log__meta">Every QC photo on the job; photo reports</span></Link>
        <Link to="turnover" className="pm-log"><span className="pm-log__name">Turnover Books</span><span className="pm-log__meta">Compile records, forms and documents into one book</span></Link>
        {canManage(myRole) && <>
          <Link to="sov" className="pm-log pm-log--money"><span className="pm-log__name">Schedule of Values</span><span className="pm-log__meta">Billing lines</span></Link>
          <Link to="payapps" className="pm-log pm-log--money"><span className="pm-log__name">Pay Applications</span><span className="pm-log__meta">G702 / G703</span></Link>
        </>}
        <Link to="timesheets" className="pm-log"><span className="pm-log__name">Crew Timesheets</span><span className="pm-log__meta">Hours by day and cost code</span></Link>
        {canManage(myRole) && <Link to="certpayroll" className="pm-log pm-log--money"><span className="pm-log__name">Certified Payroll</span><span className="pm-log__meta">WH-347</span></Link>}
        <Link to="bidpackage" className="pm-log"><span className="pm-log__name">Bid Package</span><span className="pm-log__meta">Bid checklist</span></Link>
        {canManage(myRole) && <Link to="estimates" className="pm-log pm-log--money"><span className="pm-log__name">Estimates</span><span className="pm-log__meta">Cost build-up and bid</span></Link>}
        {canManage(myRole) && <Link to="proposals" className="pm-log pm-log--money"><span className="pm-log__name">Proposals</span><span className="pm-log__meta">Priced proposals from estimates</span></Link>}
      </div>
    </div>
  );
}

function ProjectEdit({ p, reload }: Area) {
  const nav = useNavigate();
  const [v, setV] = useState<Record<string, string>>({
    name: p.name, number: p.number ?? '', client: p.client ?? '', location: p.location ?? '', phase: p.phase,
    project_type: p.project_type ?? '', contract_amount: p.contract_amount == null ? '' : String(p.contract_amount),
    retainage_pct: String(Math.round((Number(p.retainage_pct) || 0) * 1000) / 10), ntp_on: p.ntp_on ?? '',
    duration_days: p.duration_days == null ? '' : String(p.duration_days),
    ownerPM: p.details?.ownerPM ?? '', ownerQA: p.details?.ownerQA ?? '', designer: p.details?.designer ?? '',
    pm: p.details?.pm ?? '', superintendent: p.details?.superintendent ?? '', qc: p.details?.qc ?? '' });
  const [err, setErr] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr('');
    const patch: Record<string, unknown> = { name: v.name, number: v.number || null, client: v.client || null,
      location: v.location || null, phase: v.phase, project_type: v.project_type || null,
      contract_amount: v.contract_amount ? Number(v.contract_amount.replace(/[$,]/g, '')) : null,
      retainage_pct: (Number(v.retainage_pct) || 0) / 100, ntp_on: v.ntp_on || null,
      duration_days: v.duration_days ? Number(v.duration_days) : null,
      details: { ownerPM: v.ownerPM, ownerQA: v.ownerQA, designer: v.designer, pm: v.pm, superintendent: v.superintendent, qc: v.qc } };
    const { error } = await supabase.rpc('update_project_pm', { p_project: p.id, p_patch: patch });
    if (error) { setErr(errorText(error)); return; }
    await reload(); nav('..');
  }
  const L = (k: string, label: string, w: number, type = 'text') =>
    <label className={'w' + w}>{label}<input type={type} value={v[k]} onChange={set(k)} /></label>;
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Edit project" />
      <form className="card pm-form" onSubmit={submit}>
        {L('name', 'Project name', 8)}{L('number', 'Project no.', 4)}{L('client', 'Client / owner', 6)}{L('location', 'Location', 6)}
        <label className="w3">Phase<select value={v.phase} onChange={set('phase')}>{PHASES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label className="w3">Type<select value={v.project_type} onChange={set('project_type')}><option value="">—</option>{PTYPES.map((x) => <option key={x}>{x}</option>)}</select></label>
        {L('contract_amount', 'Original contract amount', 3)}{L('retainage_pct', 'Retainage %', 3)}
        {L('ntp_on', 'Notice to proceed', 3, 'date')}{L('duration_days', 'Duration (days)', 3)}
        <h3 className="w12 pm-sub">People</h3>
        {L('pm', 'Project manager', 4)}{L('superintendent', 'Superintendent', 4)}{L('qc', 'QC manager', 4)}
        {L('ownerPM', "Owner's PM / COR", 4)}{L('ownerQA', "Owner's QA", 4)}{L('designer', 'Designer / A-E', 4)}
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary">Save</button><Link className="btn" to="..">Cancel</Link></div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ team
const ROLE_LABEL: Record<string, string> = { admin: 'Admin', manager: 'Manager', inspector: 'Project staff (QC inspector)', auditor: 'Auditor (read only)', viewer: 'Viewer (read only)' };
const RANK: Record<string, number> = { owner: 6, admin: 5, manager: 4, inspector: 3, auditor: 2, viewer: 1 };
interface TeamRow { user_id: string; role: OrgRole; role_note: string | null }
function TeamPage({ p, myRole }: Area) {
  const [rows, setRows] = useState<TeamRow[] | null>(null);
  const [people, setPeople] = useState<{ user_id: string; name: string; role: OrgRole }[]>([]);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const isAdmin = RANK[myRole ?? ''] >= 5;
  const load = useCallback(async () => {
    const [t, n, m] = await Promise.all([
      supabase.from('project_members').select('user_id,role,role_note').eq('project_id', p.id),
      supabase.rpc('org_member_names', { p_org: p.org_id }),
      supabase.from('org_members').select('user_id,role').eq('org_id', p.org_id)]);
    setRows((t.data as TeamRow[]) ?? []);
    const names = new Map(((n.data ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name]));
    setPeople(((m.data ?? []) as { user_id: string; role: OrgRole }[]).map((x) => ({ ...x, name: names.get(x.user_id) ?? 'Member' })));
  }, [p.id, p.org_id]);
  useEffect(() => { load(); }, [load]);
  const grantable = Object.keys(ROLE_LABEL).filter((r) => RANK[r] <= RANK[myRole ?? '']);
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(''); setMsg('');
    const f = new FormData(e.currentTarget);
    const { error } = await supabase.from('project_members').insert({ project_id: p.id, org_id: p.org_id, user_id: String(f.get('user')),
      role: String(f.get('role')), role_note: String(f.get('note') || '') || null });
    if (error) setErr(errorText(error)); else { setMsg('Added to the project.'); e.currentTarget.reset(); load(); }
  }
  async function setRole(uid: string, role: string) {
    const { error } = await supabase.from('project_members').update({ role }).eq('project_id', p.id).eq('user_id', uid);
    if (error) setErr(errorText(error)); else load();
  }
  async function remove(uid: string) {
    const { error } = await supabase.from('project_members').delete().eq('project_id', p.id).eq('user_id', uid);
    if (error) setErr(errorText(error)); else load();
  }
  const name = (uid: string) => people.find((x) => x.user_id === uid)?.name ?? 'Member';
  const companyWide = people.filter((x) => RANK[x.role] >= 4);
  const free = people.filter((x) => !rows?.some((r) => r.user_id === x.user_id));
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Project team" />
      <p className="small muted">Company owners, admins and managers see every project. Everyone else sees only the projects they're added to here, with the role set here — up to admin. A higher role here applies on this project only (for example, a QC inspector who is this job's manager sees its billing).</p>
      {err && <p className="error">{err}</p>}{msg && <p className="info">{msg}</p>}
      <div className="pm-table card"><table>
        <thead><tr><th>Person</th><th>Company role</th><th>Role on this project</th><th>Note</th><th /></tr></thead>
        <tbody>
          {(rows ?? []).map((r) => (
            <tr key={r.user_id}><td><strong>{name(r.user_id)}</strong></td><td className="small">{people.find((x) => x.user_id === r.user_id)?.role ?? '—'}</td>
              <td>{isAdmin ? <select value={r.role} onChange={(e) => setRole(r.user_id, e.target.value)}>{grantable.map((g) => <option key={g} value={g}>{ROLE_LABEL[g]}</option>)}</select> : ROLE_LABEL[r.role]}</td>
              <td className="small">{r.role_note ?? ''}</td>
              <td className="right">{isAdmin && <button className="btn sm danger" onClick={() => remove(r.user_id)}>Remove</button>}</td></tr>))}
          {companyWide.filter((x) => !rows?.some((r) => r.user_id === x.user_id)).map((x) => (
            <tr key={x.user_id} className="muted"><td>{x.name}</td><td className="small">{x.role}</td><td className="small">All projects (company {x.role})</td><td /><td /></tr>))}
        </tbody>
      </table>
        {isAdmin && free.length > 0 && (
          <form className="pm-form pm-addline" onSubmit={add}>
            <label className="w4">Person<select name="user" required>{free.map((x) => <option key={x.user_id} value={x.user_id}>{x.name} ({x.role})</option>)}</select></label>
            <label className="w4">Role on this project<select name="role" defaultValue="inspector">{grantable.map((g) => <option key={g} value={g}>{ROLE_LABEL[g]}</option>)}</select></label>
            <label className="w2">Note<input name="note" placeholder="e.g. Welding QC" /></label>
            <div className="w2 pm-addline__btn"><button className="btn primary">Add</button></div>
          </form>)}
        {!isAdmin && <p className="small muted pm-addline">Only an admin can change the team.</p>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ logs
function LogPage({ p, recs, reload, myRole }: Area) {
  const { kind = '' } = useParams();
  const def = logDef(kind);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<PmRecord | 'new' | null>(null);
  const [printing, setPrinting] = useState<PmRecord | null>(null);
  const [msg, setMsg] = useState('');
  if (!def) return <Navigate to="../.." replace />;
  const rows = recs.filter((r) => r.kind === def.kind);
  const shown = rows.filter((r) => (!status || r.status === status)
    && (!q || JSON.stringify([r.number, r.title, r.data]).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.number.localeCompare(a.number, undefined, { numeric: true }) || b.rev.localeCompare(a.rev));

  async function addCloseoutTemplate() {
    const base = p.substantial_on ?? new Date().toISOString().slice(0, 10);
    const ins = CLOSEOUT_TEMPLATE.filter((t) => !rows.some((r) => r.title === t)).map((t, i) => ({
      org_id: p.org_id, project_id: p.id, kind: 'closeout', number: String(i + 1).padStart(3, '0'), title: t,
      status: 'Not Started', ball_in_court: p.details?.pm || null, due_on: addDays(base, i < 2 ? 0 : i < 10 ? 30 : 60), data: {} }));
    const { error } = await supabase.from('pm_records').insert(ins);
    setMsg(error ? errorText(error) : `Added ${ins.length} closeout items.`);
    await reload();
  }

  return (
    <div className="pm">
      <ProjectHeader p={p} title={def.label}>
        {def.kind === 'closeout' && canWrite(myRole) && rows.length === 0 && <button className="btn" onClick={addCloseoutTemplate}>Add standard closeout list</button>}
        {def.kind === 'deficiency' && rows.length > 0 && <button className="btn" onClick={() => setPrinting({ id: 'punch' } as PmRecord)}>Print punch list</button>}
        {canWrite(myRole) && <button className="btn primary" onClick={() => setEditing('new')}>New {lower(def)}</button>}
      </ProjectHeader>
      {msg && <p className="info">{msg}</p>}
      <div className="pm-toolbar">
        <input type="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>{def.statuses.map((s) => <option key={s}>{s}</option>)}
        </select>
        <span className="small muted">{shown.length} of {rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <div className="card center"><p className="muted">No {def.label.toLowerCase()} on this project yet.</p></div>
      ) : (
        <div className="pm-table card">
          <table>
            <thead><tr>{def.columns.map((c) => <th key={c.k} className={c.money ? 'num' : ''}>{c.label}</th>)}<th /></tr></thead>
            <tbody>
              {shown.map((r) => {
                const v = toForm(def, r);
                const late = isLate(def, r);
                return (
                  <tr key={r.id} className={late ? 'late' : ''} onClick={() => setEditing(r)}>
                    {def.columns.map((c) => (
                      <td key={c.k} className={c.money ? 'num' : c.k === 'number' || c.k === 'rev' ? 'mono' : ''}>
                        {c.k === 'status' ? <Status s={r.status} late={late} />
                          : c.money ? money(Number(v[c.k]) || null)
                          : c.date ? fdate(v[c.k]) : v[c.k] || '—'}
                      </td>))}
                    <td className="right nowrap" onClick={(e) => e.stopPropagation()}>
                      <button className="btn sm" onClick={() => setPrinting(r)}>Print</button>
                    </td>
                  </tr>);
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <RecordEditor def={def} p={p} rows={rows} rec={editing === 'new' ? null : editing} myRole={myRole}
        onClose={() => setEditing(null)} onSaved={async (m) => { setEditing(null); setMsg(m); await reload(); }} />}
      {printing && <PrintSheet def={def} p={p} rec={printing.id === 'punch' ? null : printing}
        punch={printing.id === 'punch' ? rows.filter((r) => r.status !== 'Verified') : undefined} onClose={() => setPrinting(null)} />}
    </div>
  );
}

function RecordEditor({ def, p, rows, rec, myRole, onClose, onSaved }: {
  def: LogDef; p: Project; rows: PmRecord[]; rec: PmRecord | null; myRole: OrgRole | null;
  onClose: () => void; onSaved: (msg: string) => void;
}) {
  const { session } = useAuth();
  const [v, setV] = useState<Record<string, string>>(() => {
    const f = toForm(def, rec);
    if (!rec && def.fields.some((x) => x.k === 'number')) f.number = nextNumber(rows);
    if (!rec && def.kind === 'daily') f.by = p.details?.qc || p.details?.superintendent || '';
    if (!rec && def.kind === 'rfi') { f.from = p.details?.pm ?? ''; f.to = p.details?.designer || p.details?.ownerPM || ''; }
    if (!rec && def.kind === 'transmittal') { f.from = p.details?.pm ?? ''; f.to = p.details?.ownerQA || p.details?.ownerPM || ''; }
    return f;
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const readOnly = !canWrite(myRole);

  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const vals = { ...v };
    if (def.kind === 'closeout' && vals.status === 'Complete' && !vals.done) vals.done = new Date().toISOString().slice(0, 10);
    const row = fromForm(def, vals);
    const q = rec
      ? supabase.from('pm_records').update(row).eq('id', rec.id)
      : supabase.from('pm_records').insert({ ...row, org_id: p.org_id, project_id: p.id, kind: def.kind });
    const { error } = await q;
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    onSaved(`${def.one} ${String(row.number)} ${rec ? 'saved' : 'added'}.`);
  }

  // Submittal resubmittal: a new rev of the same number (Black Bull resubmit()).
  async function resubmit() {
    if (!rec) return;
    setBusy(true);
    const next = String((parseInt(rec.rev, 10) || 0) + 1);
    const { error } = await supabase.from('pm_records').insert({
      org_id: p.org_id, project_id: p.id, kind: 'submittal', number: rec.number, rev: next, title: rec.title,
      status: 'Not Submitted', due_on: rec.due_on, ball_in_court: rec.ball_in_court, parent_id: rec.id,
      data: { ...rec.data, submitted: '', returned: '', action: '', notes: '' } });
    if (!error && !['Approved', 'Approved as Noted'].includes(rec.status))
      await supabase.from('pm_records').update({ status: 'Resubmit' }).eq('id', rec.id);
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    onSaved(`Resubmittal ${rec.number} rev ${next} created.`);
  }

  // PCO → owner CO (or federal Mod), as in Black Bull convertPco().
  async function convertPco() {
    if (!rec) return;
    setBusy(true);
    const nonPco = rows.filter((r) => r.data?.type !== 'PCO');
    const type = p.project_type === 'Federal' ? 'Mod' : 'CO';
    const { error } = await supabase.from('pm_records').insert({
      org_id: p.org_id, project_id: p.id, kind: 'change', number: `${type}-${nextNumber(nonPco)}`, title: rec.title,
      status: 'Submitted', amount: rec.amount, days: rec.days, parent_id: rec.id, record_date: rec.record_date,
      data: { ...rec.data, type, pco: rec.number, dateSubmitted: new Date().toISOString().slice(0, 10), dateExec: '' } });
    if (!error) await supabase.from('pm_records').update({ status: 'Approved' }).eq('id', rec.id);
    setBusy(false);
    if (error) { setErr(errorText(error)); return; }
    onSaved(`PCO ${rec.number} converted to ${type}.`);
  }

  async function remove() {
    if (!rec) return;
    const { error, count } = await supabase.from('pm_records').delete({ count: 'exact' }).eq('id', rec.id);
    if (error) { setErr(errorText(error)); return; }
    if (count === 0) { setErr('Only a manager can delete records.'); return; }
    onSaved(`${def.one} ${rec.number} deleted.`);
  }

  return (
    <Modal title={rec ? `${def.one} ${rec.number}${def.kind === 'submittal' ? ` rev ${rec.rev}` : ''}` : `New ${lower(def)}`} onClose={onClose}>
      <form className="pm-form" onSubmit={save}>
        <fieldset disabled={readOnly || busy} className="pm-form pm-fieldset">
          {def.fields.map((f) => <FieldInput key={f.k} f={f} value={v[f.k] ?? ''} onChange={(x) => setV({ ...v, [f.k]: x })} />)}
        </fieldset>
        {rec && <RecordFiles rec={rec} label={`${def.one} ${rec.number}${def.kind === 'submittal' ? ` rev ${rec.rev}` : ''}`}
          canAdd={canWrite(myRole)} canManage={canManage(myRole)} userId={session?.user.id ?? ''} />}
        {!rec && <p className="small muted w12">Save first, then attach files.</p>}
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row between">
          <div className="row">
            {!readOnly && <button className="btn primary" disabled={busy}>Save</button>}
            <button type="button" className="btn" onClick={onClose}>Close</button>
            {rec && def.kind === 'submittal' && !readOnly && <button type="button" className="btn" onClick={resubmit} disabled={busy}>Create resubmittal</button>}
            {rec && def.kind === 'change' && rec.data?.type === 'PCO' && rec.status !== 'Approved' && canManage(myRole) &&
              <button type="button" className="btn" onClick={convertPco} disabled={busy}>Convert to {p.project_type === 'Federal' ? 'Mod' : 'CO'}</button>}
          </div>
          {rec && canManage(myRole) && <button type="button" className="btn danger" onClick={remove}>Delete</button>}
        </div>
        {def.kind === 'change' && !canManage(myRole) && <p className="small muted w12">A manager approves and executes changes.</p>}
      </form>
    </Modal>
  );
}

function FieldInput({ f, value, onChange }: { f: Field; value: string; onChange: (v: string) => void }) {
  const cls = 'w' + (f.w ?? 12);
  if (f.type === 'textarea') return <label className={cls}>{f.label}<textarea rows={f.rows ?? 3} placeholder={f.ph} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
  if (f.type === 'select') return (
    <label className={cls}>{f.label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {!(f.options ?? []).some((o) => (Array.isArray(o) ? o[0] : o) === value) && <option value={value}>{value || '—'}</option>}
        {(f.options ?? []).map((o) => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>)}
      </select>
    </label>);
  return (
    <label className={cls}>{f.label}
      <input type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'money' || f.type === 'number' ? 'decimal' : undefined}
        required={f.req} placeholder={f.ph} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>);
}

// ----------------------------------------------------------------- print
function PrintSheet({ def, p, rec, punch, onClose }: { def: LogDef; p: Project; rec: PmRecord | null; punch?: PmRecord[]; onClose: () => void }) {
  const v = rec ? toForm(def, rec) : {};
  return (
    <Modal title="Print preview" onClose={onClose} wide>
      <div className="row" style={{ marginBottom: 12 }}><button className="btn primary" onClick={() => window.print()}>Print</button><button className="btn" onClick={onClose}>Close</button></div>
      <div className="print-area pm-sheet">
        <div className="pm-sheet__head">
          <div><strong>{punch ? 'Punch List' : def.one}{rec ? ` ${rec.number}` : ''}{rec && def.kind === 'submittal' ? ` Rev ${rec.rev}` : ''}</strong>
            <div className="small">{p.name}{p.number ? ` · ${p.number}` : ''}</div></div>
          <div className="small right">{p.client}<br />{p.location}</div>
        </div>
        {rec && (
          <table className="pm-sheet__kv"><tbody>
            {def.fields.filter((f) => v[f.k]).map((f) => (
              <tr key={f.k}><th>{f.label}</th><td>{f.type === 'date' ? fdate(v[f.k]) : f.type === 'money' ? money(Number(v[f.k]), 2)
                : f.type === 'select' && f.options?.some(Array.isArray) ? ((f.options.find((o) => Array.isArray(o) && o[0] === v[f.k]) as [string, string] | undefined)?.[1] ?? v[f.k])
                : <span style={{ whiteSpace: 'pre-wrap' }}>{v[f.k]}</span>}</td></tr>))}
          </tbody></table>)}
        {punch && (
          <table className="pm-sheet__grid"><thead><tr><th>No.</th><th>Deficiency</th><th>Location</th><th>Responsible</th><th>Correct by</th><th>Status</th></tr></thead>
            <tbody>{punch.map((r) => <tr key={r.id}><td>{r.number}</td><td>{r.title}</td><td>{r.data?.location}</td><td>{r.ball_in_court}</td><td>{fdate(r.due_on)}</td><td>{r.status}</td></tr>)}</tbody></table>)}
        <div className="pm-sheet__sign">
          <div>Prepared by<span /></div><div>Date<span /></div><div>Reviewed / accepted<span /></div>
        </div>
      </div>
    </Modal>
  );
}

// --------------------------------------------------------- SOV and pay apps
function useSov(pid: string) {
  const [sov, setSov] = useState<SovLine[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('sov_lines').select('*').eq('project_id', pid).order('sort').order('item');
    setSov((data as SovLine[]) ?? []);
  }, [pid]);
  useEffect(() => { load(); }, [load]);
  return { sov, load };
}

function SovPage({ p, recs, myRole }: Area) {
  const { sov, load } = useSov(p.id);
  const [v, setV] = useState({ item: '', description: '', scheduled: '' });
  const [err, setErr] = useState('');
  if (!canManage(myRole)) return <div className="pm"><ProjectHeader p={p} title="Schedule of Values" /><p className="warn-text">Billing pages are for managers and up.</p></div>;
  const total = (sov ?? []).reduce((s, l) => s + (Number(l.scheduled) || 0), 0);
  const cv = contractValue(p, recs.filter((r) => r.kind === 'change'));
  async function add(e: FormEvent) {
    e.preventDefault(); setErr('');
    const item = v.item || String((sov?.length ?? 0) + 1).padStart(3, '0');
    const { error } = await supabase.from('sov_lines').insert({ org_id: p.org_id, project_id: p.id, item,
      description: v.description, scheduled: Number(v.scheduled.replace(/[$,]/g, '')) || 0, sort: (sov?.length ?? 0) + 1 });
    if (error) { setErr(errorText(error)); return; }
    setV({ item: '', description: '', scheduled: '' }); load();
  }
  async function update(l: SovLine, patch: Partial<SovLine>) {
    const { error } = await supabase.from('sov_lines').update(patch).eq('id', l.id);
    if (error) setErr(errorText(error)); else load();
  }
  async function remove(l: SovLine) { await supabase.from('sov_lines').delete().eq('id', l.id); load(); }
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Schedule of Values" />
      <div className="kpis">
        <Kpi label="Scheduled total" value={money(total)} sub={`${sov?.length ?? 0} lines`} />
        <Kpi label="Contract value" value={money(cv)} sub={Math.abs(total - cv) < 0.5 ? 'Balanced' : `Off by ${money(cv - total)}`} warn={Math.abs(total - cv) >= 0.5} />
      </div>
      <div className="pm-table card">
        <table>
          <thead><tr><th>Item</th><th>Description of work</th><th className="num">Scheduled value</th><th>Retainage</th><th /></tr></thead>
          <tbody>
            {(sov ?? []).map((l) => (
              <tr key={l.id}>
                <td className="mono">{l.item}</td><td>{l.description}</td>
                <td className="num"><input className="pm-cell" defaultValue={String(l.scheduled)} onBlur={(e) => {
                  const n = Number(e.target.value.replace(/[$,]/g, '')) || 0; if (n !== Number(l.scheduled)) update(l, { scheduled: n }); }} /></td>
                <td><input type="checkbox" checked={l.retainage} onChange={(e) => update(l, { retainage: e.target.checked })} /></td>
                <td className="right"><button className="btn sm danger" onClick={() => remove(l)}>Remove</button></td>
              </tr>))}
          </tbody>
        </table>
        <form className="pm-form pm-addline" onSubmit={add}>
          <label className="w2">Item<input value={v.item} onChange={(e) => setV({ ...v, item: e.target.value })} placeholder="auto" /></label>
          <label className="w6">Description<input required value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="Mobilization" /></label>
          <label className="w2">Scheduled value<input required inputMode="decimal" value={v.scheduled} onChange={(e) => setV({ ...v, scheduled: e.target.value })} /></label>
          <div className="w2 pm-addline__btn"><button className="btn primary">Add line</button></div>
        </form>
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  );
}

function usePayApps(pid: string) {
  const [apps, setApps] = useState<PayApp[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('pay_apps').select('*').eq('project_id', pid).order('number');
    setApps((data as PayApp[]) ?? []);
  }, [pid]);
  useEffect(() => { load(); }, [load]);
  return { apps, load };
}

function PayApps({ p, myRole }: Area) {
  const { sov } = useSov(p.id);
  const { apps } = usePayApps(p.id);
  const nav = useNavigate();
  const [err, setErr] = useState('');
  if (!canManage(myRole)) return <div className="pm"><ProjectHeader p={p} title="Pay Applications" /><p className="warn-text">Billing pages are for managers and up.</p></div>;
  async function start() {
    setErr('');
    if (!sov?.length) { setErr('Build the schedule of values first.'); return; }
    const prior = apps ?? [];
    const last = prior[prior.length - 1];
    const lc = last ? payAppCalc(last, sov) : null;
    const lines = sov.map((s) => {
      const pl = lc?.lines.find((x) => x.sov.id === s.id);
      return { sov_id: s.id, prev_billed: pl ? pl.prev + pl.tp : 0, this_period: 0, stored: pl ? pl.st : 0, stored_prev: pl ? pl.st : 0 };
    });
    const { data, error } = await supabase.from('pay_apps').insert({
      org_id: p.org_id, project_id: p.id, number: prior.length + 1,
      period_from: last?.period_to ? addDays(last.period_to, 1) : p.ntp_on, period_to: new Date().toISOString().slice(0, 10),
      retainage_pct: p.retainage_pct ?? 0.1, prev_payments: lc ? lc.earnedLessRet : 0, lines }).select('id').single();
    if (error) { setErr(errorText(error)); return; }
    nav((data as { id: string }).id);
  }
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Pay Applications"><button className="btn primary" onClick={start}>New pay application</button></ProjectHeader>
      {err && <p className="error">{err}</p>}
      {!apps?.length ? <div className="card center"><p className="muted">No pay applications yet.</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>No.</th><th>Period</th><th className="num">Completed to date</th><th className="num">Retainage</th><th className="num">Due this period</th><th>Status</th></tr></thead>
          <tbody>{apps.map((a) => { const c = payAppCalc(a, sov ?? []); return (
            <tr key={a.id} onClick={() => nav(a.id)}>
              <td className="mono">#{a.number}</td><td>{fdate(a.period_from)} – {fdate(a.period_to)}</td>
              <td className="num">{money(c.total)}</td><td className="num">{money(c.retainage)}</td><td className="num">{money(c.due)}</td>
              <td><Status s={a.status} /></td></tr>); })}</tbody>
        </table></div>)}
    </div>
  );
}

function PayAppPage({ p, recs, myRole }: Area) {
  const { aid = '' } = useParams();
  const { sov } = useSov(p.id);
  const { apps, load } = usePayApps(p.id);
  const [err, setErr] = useState('');
  const [draft, setDraft] = useState<PayApp | null>(null);
  const [qbo, setQbo] = useState('');
  const [qboOn, setQboOn] = useState(false);
  useEffect(() => {
    supabase.from('integration_connections').select('status').eq('org_id', p.org_id).eq('provider_key', 'quickbooks_online').maybeSingle()
      .then(({ data }) => setQboOn(data?.status === 'connected'));
  }, [p.org_id]);
  const a = apps?.find((x) => x.id === aid) ?? null;
  useEffect(() => { if (a) setDraft(a); }, [a]);
  const c = useMemo(() => draft && sov ? payAppCalc(draft, sov) : null, [draft, sov]);
  if (!canManage(myRole)) return <Navigate to="../.." replace />;
  if (!apps || !sov) return <div className="pm muted">Loading…</div>;
  if (!a || !draft || !c) return <div className="pm"><p className="error">Pay application not found.</p></div>;
  const locked = a.status !== 'Draft';
  const cv = contractValue(p, recs.filter((r) => r.kind === 'change'));
  async function toQuickBooks() {
    setErr(''); setQbo('Sending to QuickBooks…');
    const { data: s } = await supabase.auth.getSession();
    const r = await fetch(`${functionsUrl('integrations')}/qbo/invoice`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` }, body: JSON.stringify({ pay_app_id: a!.id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { setQbo(''); setErr(j.error ?? 'QuickBooks did not accept the invoice.'); return; }
    setQbo(j.already ? 'This pay application is already in QuickBooks.' : `QuickBooks invoice ${j.doc_number} created for ${money(j.total, 2)}.`);
  }
  function toIif() {
    const f = iifInvoice(p, a!, sov!, { ar: 'Accounts Receivable', income: 'Construction Income', retainage: 'Retainage Receivable', item: 'Progress Billing' });
    download(f.name, f.text, 'text/plain');
    supabase.rpc('log_integration_export', { p_org: p.org_id, p_provider: 'quickbooks_desktop', p_action: 'invoice.exported', p_detail: { file: f.name, net: f.net } });
  }

  function setLine(sovId: string, k: 'this_period' | 'stored', val: string) {
    const n = Number(val.replace(/[$,]/g, '')) || 0;
    const lines = sov!.map((s) => {
      const l = draft!.lines.find((x) => x.sov_id === s.id) ?? { sov_id: s.id, prev_billed: 0, this_period: 0, stored: 0, stored_prev: 0 };
      return s.id === sovId ? { ...l, [k]: n } : l;
    });
    setDraft({ ...draft!, lines });
  }
  async function saveDraft() {
    setErr('');
    const { error } = await supabase.from('pay_apps').update({ lines: draft!.lines, period_from: draft!.period_from, period_to: draft!.period_to }).eq('id', a!.id);
    if (error) setErr(errorText(error)); else load();
  }
  async function setStatus(s: PayApp['status']) {
    setErr('');
    if (s !== 'Draft' && Math.abs(c!.scheduled - cv) > 0.5) { setErr('Balance the schedule of values to the contract value before submitting.'); return; }
    if (a!.status === 'Draft') {
      const { error } = await supabase.from('pay_apps').update({ lines: draft!.lines }).eq('id', a!.id);
      if (error) { setErr(errorText(error)); return; }
    }
    const { error } = await supabase.from('pay_apps').update({ status: s }).eq('id', a!.id);
    if (error) setErr(errorText(error)); else load();
  }
  return (
    <div className="pm">
      <ProjectHeader p={p} title={`Pay Application #${a.number}`}>
        <Status s={a.status} />
        {a.status === 'Draft' && <><button className="btn" onClick={saveDraft}>Save draft</button><button className="btn primary" onClick={() => setStatus('Submitted')}>Submit</button></>}
        {a.status === 'Submitted' && <button className="btn" onClick={() => setStatus('Approved')}>Mark approved</button>}
        {a.status === 'Approved' && <button className="btn" onClick={() => setStatus('Paid')}>Mark paid</button>}
        {a.status !== 'Draft' && qboOn && <button className="btn" onClick={toQuickBooks}>Send to QuickBooks</button>}
        {a.status !== 'Draft' && <button className="btn" onClick={toIif} title="Import file for QuickBooks Desktop / Enterprise">IIF file</button>}
        <button className="btn" onClick={() => window.print()}>Print</button>
      </ProjectHeader>
      {err && <p className="error">{err}</p>}{qbo && <p className="info">{qbo}</p>}
      <div className="print-area">
        <div className="kpis">
          <Kpi label="Contract sum to date" value={money(cv)} sub={`Period ${fdate(a.period_from)} – ${fdate(a.period_to)}`} />
          <Kpi label="Completed and stored" value={money(c.total)} sub={`${Math.round(c.pcComplete * 1000) / 10}% complete`} />
          <Kpi label={`Retainage (${Math.round(Number(a.retainage_pct) * 1000) / 10}%)`} value={money(c.retainage)} sub={`Earned less retainage ${money(c.earnedLessRet)}`} />
          <Kpi label="Current payment due" value={money(c.due)} sub={`Less previous certificates ${money(c.prevPay)}`} />
        </div>
        <div className="pm-table card"><table className="pm-g703">
          <thead><tr><th>Item</th><th>Description</th><th className="num">Scheduled</th><th className="num">Previous</th><th className="num">This period</th><th className="num">Stored</th><th className="num">Total</th><th className="num">%</th><th className="num">Balance</th><th className="num">Retainage</th></tr></thead>
          <tbody>{c.lines.map((x) => (
            <tr key={x.sov.id} className={x.over ? 'late' : ''}>
              <td className="mono">{x.sov.item}</td><td>{x.sov.description}</td><td className="num">{money(x.sov.scheduled)}</td>
              <td className="num">{money(x.prev)}</td>
              <td className="num">{locked ? money(x.tp) : <input className="pm-cell" value={String(x.line.this_period || '')} onChange={(e) => setLine(x.sov.id, 'this_period', e.target.value)} />}</td>
              <td className="num">{locked ? money(x.st) : <input className="pm-cell" value={String(x.line.stored || '')} onChange={(e) => setLine(x.sov.id, 'stored', e.target.value)} />}</td>
              <td className="num">{money(x.total)}</td><td className="num">{Math.round(x.pc * 100)}%</td>
              <td className="num">{money(x.balance)}</td><td className="num">{money(x.ret)}</td>
            </tr>))}
          </tbody>
          <tfoot><tr><th /><th>Totals</th><th className="num">{money(c.scheduled)}</th><th className="num">{money(c.prev)}</th><th className="num">{money(c.tp)}</th><th className="num">{money(c.st)}</th><th className="num">{money(c.total)}</th><th className="num">{Math.round(c.pcComplete * 100)}%</th><th className="num">{money(c.balanceToFinish)}</th><th className="num">{money(c.retainage)}</th></tr></tfoot>
        </table></div>
        {c.lines.some((x) => x.over) && <p className="warn-text">A line is billed past its scheduled value.</p>}
      </div>
    </div>
  );
}

