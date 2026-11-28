import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, money, type PmRecord, type Project } from '../lib/pm';
import {
  DAYS, blankRow, cpCalc, loadCrew, tsCalc, weekDays, weekEndingOf,
  type CertPayroll, type CpRow, type Employee, type Rate, type Timesheet, type TsRow,
} from '../lib/payroll';
import { Kpi, Modal, ProjectHeader, Status, canManage, canWrite } from '../components/PmParts';

const n1 = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 1 });
const N = (v: unknown) => { const x = parseFloat(String(v ?? '').replace(/[$,\s]/g, '')); return isNaN(x) ? 0 : x; };

function useCrew(orgId: string) {
  const [crew, setCrew] = useState<{ emps: Employee[]; empMap: Map<string, Employee>; rates: Map<string, Rate> } | null>(null);
  const load = useCallback(async () => setCrew(await loadCrew(orgId)), [orgId]);
  useEffect(() => { load(); }, [load]);
  return { crew, load };
}

// Cost codes: SOV items, plus general conditions (Black Bull costCodes()).
function useCodes(pid: string) {
  const [codes, setCodes] = useState<string[]>(['01 General conditions']);
  useEffect(() => {
    supabase.from('sov_lines').select('item,description').eq('project_id', pid).order('sort').then(({ data }) => {
      const c = ((data ?? []) as { item: string; description: string }[]).map((s) => `${s.item} ${s.description}`);
      setCodes(['01 General conditions', ...c.filter((x) => !x.startsWith('01 '))]);
    });
  }, [pid]);
  return codes;
}

// ------------------------------------------------------------------ crew
export function CrewPage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const { crew, load } = useCrew(orgId);
  const [edit, setEdit] = useState<Employee | 'new' | null>(null);
  const money_ = canManage(myRole);
  return (
    <div className="pm">
      <header className="pm-head">
        <div><Link className="pm-crumb" to="..">Projects</Link><h1>Crew</h1><span className="small muted">Employees for timesheets and certified payroll</span></div>
        <div className="row"><Link className="btn" to="../training">Training &amp; certifications</Link>
        {canWrite(myRole) && <button className="btn primary" onClick={() => setEdit('new')}>Add employee</button>}</div>
      </header>
      {!crew ? <p className="muted">Loading…</p> : crew.emps.length === 0 ? <div className="card center"><p className="muted">No employees yet.</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>No.</th><th>Name</th><th>Craft</th><th>Classification</th><th>Certifications</th>{money_ && <><th className="num">Base</th><th className="num">Fringe</th><th className="num">OT ×</th></>}<th>Status</th></tr></thead>
          <tbody>{crew.emps.map((e) => { const r = crew.rates.get(e.id); return (
            <tr key={e.id} onClick={() => setEdit(e)}>
              <td className="mono">{e.employee_no ?? '—'}</td><td><strong>{e.name}</strong></td><td>{e.craft ?? '—'}</td><td>{e.classification ?? '—'}</td>
              <td className="small">{e.certs ?? ''}</td>
              {money_ && <><td className="num">{r ? money(r.rate, 2) : '—'}</td><td className="num">{r ? money(r.fringe, 2) : '—'}</td><td className="num">{r?.ot_mult ?? '—'}</td></>}
              <td><Status s={e.active ? 'Active' : 'Inactive'} /></td></tr>); })}</tbody>
        </table></div>)}
      {edit && <EmployeeEditor orgId={orgId} emp={edit === 'new' ? null : edit} rate={edit !== 'new' ? crew?.rates.get(edit.id) : undefined}
        myRole={myRole} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

function EmployeeEditor({ orgId, emp, rate, myRole, onClose, onSaved }: {
  orgId: string; emp: Employee | null; rate?: Rate; myRole: OrgRole | null; onClose: () => void; onSaved: () => void;
}) {
  const [v, setV] = useState<Record<string, string>>({
    employee_no: emp?.employee_no ?? '', name: emp?.name ?? '', craft: emp?.craft ?? '', classification: emp?.classification ?? '',
    phone: emp?.phone ?? '', certs: emp?.certs ?? '', active: emp?.active === false ? 'no' : 'yes',
    rate: rate ? String(rate.rate) : '', fringe: rate ? String(rate.fringe) : '', ot_mult: rate ? String(rate.ot_mult) : '1.5' });
  const [err, setErr] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const row = { employee_no: v.employee_no || null, name: v.name, craft: v.craft || null, classification: v.classification || null,
      phone: v.phone || null, certs: v.certs || null, active: v.active === 'yes' };
    let id = emp?.id;
    if (emp) { const { error } = await supabase.from('employees').update(row).eq('id', emp.id); if (error) { setErr(errorText(error)); return; } }
    else { id = crypto.randomUUID(); const { error } = await supabase.from('employees').insert({ id, org_id: orgId, ...row }); if (error) { setErr(errorText(error)); return; } }
    if (canManage(myRole)) {
      const { error } = await supabase.from('employee_rates').upsert({ employee_id: id, org_id: orgId, rate: N(v.rate), fringe: N(v.fringe), ot_mult: N(v.ot_mult) || 1.5 });
      if (error) { setErr(errorText(error)); return; }
    }
    onSaved();
  }
  const L = (k: string, label: string, w: number) => <label className={'w' + w}>{label}<input value={v[k]} onChange={set(k)} required={k === 'name'} /></label>;
  return (
    <Modal title={emp ? emp.name : 'Add employee'} onClose={onClose}>
      <form className="pm-form" onSubmit={save}>
        {L('employee_no', 'Employee no.', 2)}{L('name', 'Name', 6)}{L('craft', 'Craft code', 4)}
        {L('classification', 'Classification (Davis-Bacon)', 6)}{L('phone', 'Phone', 3)}
        <label className="w3">Status<select value={v.active} onChange={set('active')}><option value="yes">Active</option><option value="no">Inactive</option></select></label>
        {L('certs', 'Certifications', 12)}
        {canManage(myRole) && <>{L('rate', 'Base rate $/hr', 4)}{L('fringe', 'Fringe $/hr', 4)}{L('ot_mult', 'OT multiplier', 4)}</>}
        {err && <p className="error w12">{err}</p>}
        <div className="w12 row"><button className="btn primary">Save</button><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ timesheets
interface PArea { p: Project; recs: PmRecord[]; myRole: OrgRole | null }

export function TimesheetsPage({ p, myRole }: PArea) {
  const { crew } = useCrew(p.org_id);
  const codes = useCodes(p.id);
  const nav = useNavigate();
  const [ts, setTs] = useState<Timesheet[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    supabase.from('timesheets').select('*').eq('project_id', p.id).order('week_ending', { ascending: false })
      .then(({ data }) => setTs((data as Timesheet[]) ?? []));
  }, [p.id]);
  if (!ts || !crew) return <div className="pm muted">Loading…</div>;
  const tots = ts.map((t) => tsCalc(t, crew.empMap, crew.rates));
  const hrs = tots.reduce((s, x) => s + x.hrs, 0), cost = tots.reduce((s, x) => s + x.cost, 0), ot = tots.reduce((s, x) => s + x.ot, 0);
  const m = canManage(myRole);

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr('');
    const f = new FormData(e.currentTarget);
    const we = weekEndingOf(String(f.get('we')));
    if (ts!.some((t) => t.week_ending === we)) { setErr('A timesheet for that week already exists.'); return; }
    const last = ts![0];
    const copy = String(f.get('copy'));
    const active = crew!.emps.filter((x) => x.active);
    const rows: TsRow[] = copy === 'last' && last ? last.rows.map((r) => ({ ...blankRow(r.empId, r.code), perDiem: r.perDiem || 0 }))
      : copy === 'none' ? [] : active.map((x) => blankRow(x.id, codes[1] ?? codes[0]));
    const { data, error } = await supabase.from('timesheets').insert({ org_id: p.org_id, project_id: p.id, week_ending: we,
      foreman: String(f.get('foreman') || '') || null, status: 'Draft', rows }).select('id').single();
    if (error) { setErr(errorText(error)); return; }
    nav((data as { id: string }).id);
  }

  return (
    <div className="pm">
      <ProjectHeader p={p} title="Crew Timesheets">
        <Link className="btn" to="../../crew">Crew</Link>
        {canWrite(myRole) && <button className="btn primary" onClick={() => setStarting(true)}>New week</button>}
      </ProjectHeader>
      <div className="kpis">
        <Kpi label="Hours to date" value={n1(hrs)} sub={`${n1(ot)} overtime`} />
        {m && <Kpi label="Labor cost to date" value={money(cost)} sub="Wages + fringe + per diem" />}
        <Kpi label="Pending approval" value={String(ts.filter((t) => t.status === 'Submitted').length)} sub={`${ts.filter((t) => t.status === 'Draft').length} draft`} />
      </div>
      {ts.length === 0 ? <div className="card center"><p className="muted">No timesheets yet. Start a week and enter the crew's hours by day and cost code.</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>Week ending</th><th className="num">Crew</th><th className="num">ST hours</th><th className="num">OT hours</th><th className="num">Total</th>{m && <th className="num">Labor cost</th>}<th>Foreman</th><th>Status</th></tr></thead>
          <tbody>{ts.map((t, i) => (
            <tr key={t.id} onClick={() => nav(t.id)}>
              <td><strong>{fdate(t.week_ending)}</strong></td><td className="num">{t.rows.length}</td>
              <td className="num">{n1(tots[i].st)}</td><td className="num">{n1(tots[i].ot)}</td><td className="num"><b>{n1(tots[i].hrs)}</b></td>
              {m && <td className="num">{money(tots[i].cost)}</td>}<td>{t.foreman ?? '—'}</td><td><Status s={t.status} /></td></tr>))}</tbody>
        </table></div>)}
      {starting && (
        <Modal title="New weekly timesheet" onClose={() => setStarting(false)}>
          <form className="pm-form" onSubmit={start}>
            <label className="w4">Week ending (Saturday)<input type="date" name="we" required defaultValue={weekEndingOf(new Date().toISOString().slice(0, 10))} /></label>
            <label className="w8">Foreman / prepared by<input name="foreman" defaultValue={p.details?.superintendent ?? ''} /></label>
            <label className="w12">Crew<select name="copy" defaultValue="last"><option value="last">Same crew as last week</option><option value="all">All active employees</option><option value="none">Start empty</option></select></label>
            {crew.emps.length === 0 && <p className="warn-text w12">Add employees under Crew first.</p>}
            {err && <p className="error w12">{err}</p>}
            <div className="w12 row"><button className="btn primary">Start week</button><button type="button" className="btn" onClick={() => setStarting(false)}>Cancel</button></div>
          </form>
        </Modal>)}
    </div>
  );
}

export function TimesheetPage({ p, myRole }: PArea) {
  const { tid = '' } = useParams();
  const { crew } = useCrew(p.org_id);
  const codes = useCodes(p.id);
  const [t, setT] = useState<Timesheet | null>(null);
  const [rows, setRows] = useState<TsRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('timesheets').select('*').eq('id', tid).maybeSingle();
    setT(data as Timesheet | null); setRows((data as Timesheet | null)?.rows ?? []); setDirty(false);
  }, [tid]);
  useEffect(() => { load(); }, [load]);
  const calc = useMemo(() => t && crew ? tsCalc({ ...t, rows }, crew.empMap, crew.rates) : null, [t, rows, crew]);
  if (!t || !crew || !calc) return <div className="pm muted">Loading…</div>;
  const locked = t.status === 'Approved' && !canManage(myRole) || t.status !== 'Draft' && !canManage(myRole) || !canWrite(myRole);
  const days = weekDays(t.week_ending);
  const m = canManage(myRole);

  const setCell = (i: number, k: 'st' | 'ot', d: number, val: string) => {
    setRows(rows.map((r, j) => j !== i ? r : { ...r, [k]: r[k].map((x, z) => z === d ? N(val) : x) })); setDirty(true);
  };
  const setField = (i: number, k: keyof TsRow, val: string) => { setRows(rows.map((r, j) => j !== i ? r : { ...r, [k]: k === 'perDiem' ? N(val) : val })); setDirty(true); };
  async function save(status?: Timesheet['status']) {
    setErr(''); setMsg('');
    const patch: Record<string, unknown> = { rows };
    if (status) patch.status = status;
    const { error } = await supabase.from('timesheets').update(patch).eq('id', t!.id);
    if (error) { setErr(errorText(error)); return; }
    setMsg(status ? `Timesheet ${status.toLowerCase()}.` : 'Saved.'); await load();
  }
  const unused = crew.emps.filter((e) => e.active);

  return (
    <div className="pm">
      <ProjectHeader p={p} title={`Timesheet · week ending ${fdate(t.week_ending)}`}>
        <Status s={t.status} />
        {!locked && <button className="btn" onClick={() => save()} disabled={!dirty}>Save</button>}
        {t.status === 'Draft' && canWrite(myRole) && <button className="btn primary" onClick={() => save('Submitted')}>Submit for approval</button>}
        {t.status === 'Submitted' && m && <button className="btn primary" onClick={() => save('Approved')}>Approve</button>}
        {t.status !== 'Draft' && m && <button className="btn" onClick={() => save('Draft')}>Reopen</button>}
      </ProjectHeader>
      {msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      <div className="kpis">
        <Kpi label="Total hours" value={n1(calc.hrs)} sub={`${n1(calc.st)} ST · ${n1(calc.ot)} OT`} />
        <Kpi label="Crew" value={String(new Set(rows.map((r) => r.empId)).size)} sub={t.foreman ? `Foreman ${t.foreman}` : ''} />
        {m && <Kpi label="Labor cost" value={money(calc.cost)} sub="Wages + fringe + per diem" />}
      </div>
      <div className="pm-table card">
        <table className="pm-ts">
          <thead><tr><th>Employee</th><th>Cost code</th><th />{DAYS.map((d, i) => <th key={d} className="num">{d}<div className="small muted">{days[i].slice(5)}</div></th>)}<th className="num">Hours</th><th className="num">Per diem</th>{m && <th className="num">Cost</th>}{!locked && <th />}</tr></thead>
          <tbody>
            {rows.map((r, i) => (['st', 'ot'] as const).map((k) => (
              <tr key={i + k} className={k === 'ot' ? 'pm-ts__ot' : ''}>
                {k === 'st' && <>
                  <td rowSpan={2}>{locked ? (crew.empMap.get(r.empId)?.name ?? '—') : (
                    <select value={r.empId} onChange={(e) => setField(i, 'empId', e.target.value)}>
                      {!crew.empMap.has(r.empId) && <option value={r.empId}>—</option>}
                      {crew.emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>)}
                    <div className="small muted">{crew.empMap.get(r.empId)?.classification}</div></td>
                  <td rowSpan={2}>{locked ? r.code : (
                    <select value={r.code} onChange={(e) => setField(i, 'code', e.target.value)}>
                      {!codes.includes(r.code) && <option>{r.code}</option>}{codes.map((c) => <option key={c}>{c}</option>)}</select>)}</td>
                </>}
                <td className="small muted">{k.toUpperCase()}</td>
                {r[k].map((h, d) => <td key={d} className="num">{locked ? (h || '') : <input className="pm-hr" inputMode="decimal" value={h || ''} onChange={(e) => setCell(i, k, d, e.target.value)} />}</td>)}
                <td className="num">{n1(r[k].reduce((s, x) => s + N(x), 0))}</td>
                {k === 'st' ? <>
                  <td rowSpan={2} className="num">{locked ? money(r.perDiem) : <input className="pm-hr" inputMode="decimal" value={r.perDiem || ''} onChange={(e) => setField(i, 'perDiem', e.target.value)} />}</td>
                  {m && <td rowSpan={2} className="num">{money(calc.rows[i]?.cost)}</td>}
                  {!locked && <td rowSpan={2}><button className="btn sm danger" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setDirty(true); }}>✕</button></td>}
                </> : null}
              </tr>)))}
          </tbody>
        </table>
        {!locked && unused.length > 0 && (
          <div className="pm-addline row">
            <button className="btn" onClick={() => { setRows([...rows, blankRow(unused[0].id, codes[1] ?? codes[0])]); setDirty(true); }}>Add row</button>
            <span className="small muted">Use a second row for the same person to split hours across cost codes.</span>
          </div>)}
      </div>
      <div className="card"><h3 style={{ marginTop: 0 }}>Hours by cost code</h3>
        <table><tbody>{Object.entries(calc.byCode).map(([c, v]) => <tr key={c}><td>{c}</td><td className="num">{n1(v.hrs)} h</td>{m && <td className="num">{money(v.cost)}</td>}</tr>)}</tbody></table>
      </div>
    </div>
  );
}

// ------------------------------------------------------ certified payroll
export function CertPayrollList({ p, myRole }: PArea) {
  const nav = useNavigate();
  const [cps, setCps] = useState<CertPayroll[] | null>(null);
  const [ts, setTs] = useState<Timesheet[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    supabase.from('cert_payrolls').select('*').eq('project_id', p.id).order('number').then(({ data }) => setCps((data as CertPayroll[]) ?? []));
    supabase.from('timesheets').select('*').eq('project_id', p.id).order('week_ending').then(({ data }) => setTs((data as Timesheet[]) ?? []));
  }, [p.id]);
  if (!canManage(myRole)) return <div className="pm"><ProjectHeader p={p} title="Certified Payroll" /><p className="warn-text">Payroll pages are for managers and up.</p></div>;
  if (!cps) return <div className="pm muted">Loading…</div>;
  const used = new Set(cps.map((c) => c.timesheet_id));
  const open = ts.filter((t) => !used.has(t.id) && t.status === 'Approved');
  async function create(t: Timesheet) {
    setErr('');
    const { data, error } = await supabase.from('cert_payrolls').insert({ org_id: p.org_id, project_id: p.id, timesheet_id: t.id,
      number: (cps!.reduce((m, c) => Math.max(m, c.number), 0)) + 1, week_ending: t.week_ending, status: 'Draft',
      data: { fringeMethod: 'cash', signer: p.details?.pm ?? '', title: 'Project Manager', contractNo: p.details?.solicitation ?? '', rows: [] } })
      .select('id').single();
    if (error) { setErr(errorText(error)); return; }
    nav((data as { id: string }).id);
  }
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Certified Payroll" />
      <p className="small muted">One WH-347 per approved weekly timesheet. Hours come from the timesheet; rates from the crew list.</p>
      {err && <p className="error">{err}</p>}
      {open.length > 0 && <div className="card row">{open.map((t) => <button key={t.id} className="btn primary" onClick={() => create(t)}>Start payroll for week ending {fdate(t.week_ending)}</button>)}</div>}
      {cps.length === 0 ? <div className="card center"><p className="muted">No certified payrolls yet. Approve a weekly timesheet first.</p></div> : (
        <div className="pm-table card"><table>
          <thead><tr><th>Payroll no.</th><th>Week ending</th><th>Signer</th><th>Status</th></tr></thead>
          <tbody>{cps.map((c) => <tr key={c.id} onClick={() => nav(c.id)}><td className="mono">#{c.number}</td><td>{fdate(c.week_ending)}</td><td>{c.data.signer ?? '—'}</td><td><Status s={c.status} /></td></tr>)}</tbody>
        </table></div>)}
    </div>
  );
}

export function CertPayrollPage({ p, myRole }: PArea) {
  const { cid = '' } = useParams();
  const { crew } = useCrew(p.org_id);
  const [cp, setCp] = useState<CertPayroll | null>(null);
  const [t, setT] = useState<Timesheet | undefined>();
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [view, setView] = useState<'347' | 'compliance'>('347');
  const load = useCallback(async () => {
    const { data } = await supabase.from('cert_payrolls').select('*').eq('id', cid).maybeSingle();
    const c = data as CertPayroll | null; setCp(c);
    if (c?.timesheet_id) { const r = await supabase.from('timesheets').select('*').eq('id', c.timesheet_id).maybeSingle(); setT((r.data as Timesheet) ?? undefined); }
  }, [cid]);
  useEffect(() => { load(); }, [load]);
  const calc = useMemo(() => cp && crew ? cpCalc(cp, t, crew.empMap, crew.rates) : null, [cp, t, crew]);
  if (!canManage(myRole)) return <div className="pm"><p className="warn-text">Payroll pages are for managers and up.</p></div>;
  if (!cp || !crew || !calc) return <div className="pm muted">Loading…</div>;
  const locked = cp.status === 'Submitted';
  const setRow = (empId: string, k: keyof CpRow, v: string) => {
    const rows = [...(cp.data.rows ?? [])]; const i = rows.findIndex((r) => r.empId === empId);
    if (i < 0) rows.push({ empId, [k]: v }); else rows[i] = { ...rows[i], [k]: v };
    setCp({ ...cp, data: { ...cp.data, rows } });
  };
  const setData = (k: keyof CertPayroll['data'], v: string) => setCp({ ...cp, data: { ...cp.data, [k]: v } });
  async function save(status?: CertPayroll['status']) {
    setErr(''); setMsg('');
    const data = { ...cp!.data, ...(status === 'Submitted' ? { submitted: new Date().toISOString().slice(0, 10) } : {}) };
    const { error } = await supabase.from('cert_payrolls').update({ data, ...(status ? { status } : {}) }).eq('id', cp!.id);
    if (error) { setErr(errorText(error)); return; }
    setMsg(status ? `Payroll marked ${status.toLowerCase()}.` : 'Saved.'); load();
  }
  const pay = cp.data.payDate || (t ? weekDays(t.week_ending)[6] : '');
  return (
    <div className="pm">
      <ProjectHeader p={p} title={`Certified Payroll #${cp.number}`}>
        <Status s={cp.status} />
        {!locked && <button className="btn" onClick={() => save()}>Save</button>}
        {cp.status === 'Draft' && <button className="btn" onClick={() => save('Ready')}>Mark ready</button>}
        {cp.status !== 'Submitted' && <button className="btn primary" onClick={() => save('Submitted')}>Mark submitted</button>}
        {cp.status === 'Submitted' && <button className="btn" onClick={() => save('Draft')}>Reopen</button>}
        <button className="btn" onClick={() => window.print()}>Print</button>
      </ProjectHeader>
      {msg && <p className="info">{msg}</p>}{err && <p className="error">{err}</p>}
      {!locked && (
        <div className="card pm-form">
          <label className="w3">Payroll date / signed<input type="date" value={cp.data.date ?? ''} onChange={(e) => setData('date', e.target.value)} /></label>
          <label className="w3">Pay date<input type="date" value={cp.data.payDate ?? ''} onChange={(e) => setData('payDate', e.target.value)} /></label>
          <label className="w3">Fringe benefits<select value={cp.data.fringeMethod ?? 'cash'} onChange={(e) => setData('fringeMethod', e.target.value)}><option value="cash">Paid in cash (4c)</option><option value="plans">Paid to approved plans (4a)</option></select></label>
          <label className="w3">Contract no.<input value={cp.data.contractNo ?? ''} onChange={(e) => setData('contractNo', e.target.value)} /></label>
          <label className="w6">Signer<input value={cp.data.signer ?? ''} onChange={(e) => setData('signer', e.target.value)} /></label>
          <label className="w6">Title<input value={cp.data.title ?? ''} onChange={(e) => setData('title', e.target.value)} /></label>
        </div>)}
      <div className="seg"><button aria-selected={view === '347'} onClick={() => setView('347')}>WH-347 payroll</button><button aria-selected={view === 'compliance'} onClick={() => setView('compliance')}>Statement of compliance</button></div>
      <div className="print-area pm-sheet pm-wh347">
        <div className="pm-sheet__head">
          <div><strong>{view === '347' ? 'Payroll (WH-347)' : 'Statement of Compliance'}</strong>
            <div className="small">Payroll no. {cp.number} · week ending {fdate(t?.week_ending ?? cp.week_ending)}</div></div>
          <div className="small right">{p.name}<br />{p.location}{cp.data.contractNo ? <><br />Contract {cp.data.contractNo}</> : null}</div>
        </div>
        {view === '347' ? (
          <table className="pm-sheet__grid">
            <thead><tr><th rowSpan={2}>Name / ID</th><th rowSpan={2}>W/H ex.</th><th rowSpan={2}>Classification</th><th rowSpan={2} />{calc.days.map((d, i) => <th key={d}>{DAYS[i]}<br />{d.slice(5)}</th>)}<th rowSpan={2}>Total hrs</th><th rowSpan={2}>Rate</th><th rowSpan={2}>Gross this project</th><th rowSpan={2}>Gross all work</th><th colSpan={3}>Deductions</th><th rowSpan={2}>Net wages</th></tr>
              <tr>{calc.days.map((d) => <th key={d + 'x'} />)}<th>FICA</th><th>Fed W/H</th><th>Other</th></tr></thead>
            <tbody>{calc.rows.map((r) => (['O', 'S'] as const).map((k) => (
              <tr key={r.empId + k}>
                {k === 'O' && <><td rowSpan={2}><b>{r.e?.name ?? '—'}</b><br />{r.e?.employee_no}</td>
                  <td rowSpan={2}>{locked ? r.exemptions : <input className="pm-hr" value={r.exemptions} onChange={(e) => setRow(r.empId, 'exemptions', e.target.value)} />}</td>
                  <td rowSpan={2}>{r.classification}</td></>}
                <td>{k}</td>
                {(k === 'O' ? r.ot : r.st).map((h, i) => <td key={i} className="num">{h || ''}</td>)}
                <td className="num">{n1(k === 'O' ? r.otH : r.stH)}</td>
                <td className="num">{money(k === 'O' ? r.otRate : r.stRate, 2)}</td>
                {k === 'O' && <>
                  <td rowSpan={2} className="num">{money(r.grossProj, 2)}</td>
                  <td rowSpan={2} className="num">{locked ? money(r.grossAll, 2) : <input className="pm-hr pm-hr--w" value={r.d.grossAll ?? ''} placeholder={r.grossProj.toFixed(2)} onChange={(e) => setRow(r.empId, 'grossAll', e.target.value)} />}</td>
                  <td rowSpan={2} className="num">{locked ? money(r.fica, 2) : <input className="pm-hr pm-hr--w" value={r.d.fica ?? ''} placeholder={r.fica.toFixed(2)} onChange={(e) => setRow(r.empId, 'fica', e.target.value)} />}</td>
                  <td rowSpan={2} className="num">{locked ? money(r.fed, 2) : <input className="pm-hr pm-hr--w" value={r.d.fed ?? ''} onChange={(e) => setRow(r.empId, 'fed', e.target.value)} />}</td>
                  <td rowSpan={2} className="num">{locked ? money(r.other, 2) : <input className="pm-hr pm-hr--w" value={r.d.other ?? ''} onChange={(e) => setRow(r.empId, 'other', e.target.value)} />}</td>
                  <td rowSpan={2} className="num"><b>{money(r.net, 2)}</b></td></>}
              </tr>)))}</tbody>
            <tfoot><tr><th colSpan={11} className="right">Totals</th><th className="num">{n1(calc.totalHrs)}</th><th /><th className="num">{money(calc.gross, 2)}</th><th colSpan={5} /></tr></tfoot>
          </table>
        ) : (
          <div className="pm-compliance">
            <p>Date: {fdate(cp.data.date)}</p>
            <p>I, <b>{cp.data.signer || '________________'}</b>, {cp.data.title || '________'}, do hereby state:</p>
            <p>(1) That I pay or supervise the payment of the persons employed by the contractor on <b>{p.name}</b>; that during the payroll period commencing on {fdate(calc.days[0])} and ending on {fdate(calc.days[6])}, all persons employed on said project have been paid the full weekly wages earned, that no rebates have been or will be made either directly or indirectly from the full wages earned by any person, other than permissible deductions.</p>
            <p>(2) That any payrolls otherwise under this contract required to be submitted for the above period are correct and complete; that the wage rates for laborers or mechanics contained therein are not less than the applicable wage rates contained in any wage determination incorporated into the contract; that the classifications set forth therein for each laborer or mechanic conform with the work performed.</p>
            <p>(3) That any apprentices employed in the above period are duly registered in a bona fide apprenticeship program.</p>
            <p>(4) That: {cp.data.fringeMethod === 'plans'
              ? <><b>(a) Where fringe benefits are paid to approved plans, funds, or programs</b> — in addition to the basic hourly wage rates paid, payments of fringe benefits as listed in the contract have been or will be made to appropriate programs for the benefit of such employees.</>
              : <><b>(c) Where fringe benefits are paid in cash</b> — each laborer or mechanic listed in the above referenced payroll has been paid, as indicated on the payroll, an amount not less than the sum of the applicable basic hourly wage rate plus the amount of the required fringe benefits as listed in the contract.</>}</p>
            <p>Pay date: {fdate(pay)}</p>
            <p className="small">The willful falsification of any of the above statements may subject the contractor or subcontractor to civil or criminal prosecution. See 18 U.S.C. 1001 and 31 U.S.C. 3729.</p>
            <div className="pm-sheet__sign"><div>Name and title<span /></div><div>Date<span /></div><div>Signature<span /></div></div>
          </div>
        )}
      </div>
    </div>
  );
}
