// One-time import of a Black Bull management system backup (Company & Users →
// "Back up to file", a JSON copy of its whole localStorage DB) into Draco.
// IDs are made here so links between records (SOV ↔ pay app lines, employee ↔
// timesheet rows, directory ↔ submittals) carry across. A project whose
// number already exists in the company is skipped with everything under it,
// so running the import twice does not duplicate anything.
import { supabase } from './supabase';
import { fromForm, logDef, type PmKind } from './pm';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;

export interface BbSummary { company: string; counts: Record<string, number>; projects: { number: string; name: string; phase: string }[]; users: string[] }

const LIST_KIND: [string, PmKind][] = [['submittals', 'submittal'], ['rfis', 'rfi'], ['changes', 'change'],
  ['transmittals', 'transmittal'], ['dailies', 'daily'], ['deficiencies', 'deficiency'], ['closeout', 'closeout']];

export function readBackup(text: string): Any {
  const d = JSON.parse(text);
  if (!d || !Array.isArray(d.projects) || !d.company) throw new Error('This is not a Black Bull backup file.');
  return d;
}

export function summarize(d: Any): BbSummary {
  const counts: Record<string, number> = {};
  for (const k of ['projects', 'directory', 'submittals', 'rfis', 'changes', 'transmittals', 'dailies', 'deficiencies',
    'closeout', 'sov', 'payapps', 'estimates', 'bidpackages', 'employees', 'timesheets', 'certpayroll'])
    counts[k] = Array.isArray(d[k]) ? d[k].length : 0;
  return { company: d.company?.name ?? '', counts,
    projects: d.projects.map((p: Any) => ({ number: p.number ?? '', name: p.name ?? '', phase: p.phase ?? '' })),
    users: (d.users ?? []).map((u: Any) => `${u.name} (${u.role})`) };
}

const PHASES = ['Lead', 'Bidding', 'Awarded', 'Active', 'Closeout', 'Complete', 'Lost', 'No Bid'];
const str = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const dateOrNull = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const num = (v: unknown) => { const n = parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return isNaN(n) ? null : n; };
const uuid = () => crypto.randomUUID();

async function insertAll(table: string, rows: Any[], log: (m: string) => void, label: string) {
  if (!rows.length) return 0;
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + 200));
    if (error) throw new Error(`${label}: ${error.message}`);
  }
  log(`${label}: ${rows.length}`);
  return rows.length;
}

export async function importBackup(orgId: string, d: Any, log: (m: string) => void) {
  const result: Record<string, number> = {};
  const skipped: string[] = [];

  // Projects already in Draco (by number) are left alone.
  const { data: existing } = await supabase.from('projects').select('number').eq('org_id', orgId);
  const have = new Set((existing ?? []).map((r: Any) => r.number).filter(Boolean));

  // Directory → companies (skip names already there).
  const { data: haveCos } = await supabase.from('companies').select('id,company').eq('org_id', orgId);
  const coByName = new Map((haveCos ?? []).map((c: Any) => [String(c.company).toLowerCase(), c.id as string]));
  const dirId = new Map<string, string>(); const dirName = new Map<string, string>();
  const cos: Any[] = [];
  for (const c of d.directory ?? []) {
    if (!c.company) continue;
    dirName.set(c.id, c.company);
    const found = coByName.get(String(c.company).toLowerCase());
    if (found) { dirId.set(c.id, found); continue; }
    const id = uuid(); dirId.set(c.id, id); coByName.set(String(c.company).toLowerCase(), id);
    cos.push({ id, org_id: orgId, company: String(c.company).slice(0, 160), type: String(c.type || 'Subcontractor').slice(0, 40), contact: c.contact ? String(c.contact).slice(0, 120) : null,
      phone: c.phone ? String(c.phone).slice(0, 40) : null, email: c.email ? String(c.email).slice(0, 200) : null, trades: c.trades ? String(c.trades).slice(0, 400) : null,
      data: Object.fromEntries(Object.entries({ title: c.title, address: c.address, notes: c.notes }).filter(([, v]) => v)) });
  }
  result.companies = await insertAll('companies', cos, log, 'Directory companies');

  // Projects.
  const projId = new Map<string, string>();
  for (const p of d.projects) {
    if (p.number && have.has(p.number)) { skipped.push(`${p.number} ${p.name}`); continue; }
    const { data, error } = await supabase.rpc('create_project', { p_org: orgId, p_name: p.name || p.number || 'Imported project',
      p_number: p.number || null, p_client: p.client || null, p_location: p.location || null, p_industry: null,
      p_starts: dateOrNull(p.ntp) });
    if (error) throw new Error(`Project ${p.number ?? p.name}: ${error.message}`);
    const id = (typeof data === 'string' ? data : data?.id) as string;
    projId.set(p.id, id);
    const known = new Set(['id', 'number', 'name', 'client', 'location', 'phase', 'type', 'contractAmount', 'retainage', 'duration', 'ntp', 'substantial']);
    const details: Any = { importedFrom: 'Black Bull', blackBullId: p.id };
    for (const [k, v] of Object.entries(p)) if (!known.has(k) && v !== '' && v != null) details[k] = v;
    const patch: Any = { phase: PHASES.includes(p.phase) ? p.phase : 'Active', project_type: p.type || null, details };
    if (num(p.contractAmount) != null) patch.contract_amount = num(p.contractAmount);
    if (num(p.retainage) != null) patch.retainage_pct = num(p.retainage);
    if (num(p.duration) != null) patch.duration_days = Math.round(num(p.duration)!);
    if (dateOrNull(p.ntp)) patch.ntp_on = dateOrNull(p.ntp);
    if (dateOrNull(p.substantial)) patch.substantial_on = dateOrNull(p.substantial);
    const up = await supabase.rpc('update_project_pm', { p_project: id, p_patch: patch });
    if (up.error) throw new Error(`Project ${p.number}: ${up.error.message}`);
  }
  result.projects = projId.size;
  log(`Projects: ${projId.size}${skipped.length ? ` (skipped ${skipped.length} already in Draco)` : ''}`);
  const inProj = (r: Any) => projId.get(r.projectId);

  // The 7 logs → pm_records.
  const recs: Any[] = [];
  for (const [list, kind] of LIST_KIND) {
    const def = logDef(kind)!;
    const used = new Set<string>();
    (d[list] ?? []).forEach((r: Any, i: number) => {
      const pid = inProj(r); if (!pid) return;
      const v: Record<string, string> = {};
      for (const [k, val] of Object.entries(r)) if (!['id', 'projectId'].includes(k)) v[k] = str(val);
      if (r.subId) v.sub = dirName.get(r.subId) ?? '';
      if (kind === 'transmittal' && !v.status) v.status = 'Issued';
      if (kind === 'daily' && !v.status) v.status = 'Submitted';
      const row = fromForm(def, v) as Any;
      if (kind === 'change' && v.type && v.type !== 'PCO' && !/^[A-Za-z]/.test(row.number)) row.number = `${v.type.replace(/\s+/g, '')}-${row.number}`;
      if (!row.number) row.number = kind === 'daily' && v.date ? v.date : String(i + 1).padStart(3, '0');
      let key = `${pid}|${row.number}|${row.rev}`; let n = 2;
      while (used.has(key)) { row.number = `${row.number.replace(/-\d+$/, '')}-${n++}`; key = `${pid}|${row.number}|${row.rev}`; }
      used.add(key);
      // Keep within column limits; the full text stays in data.
      if (row.title && row.title.length > 300) { row.data.fullTitle = row.title; row.title = row.title.slice(0, 297) + '…'; }
      if (row.ball_in_court && row.ball_in_court.length > 80) row.ball_in_court = row.ball_in_court.slice(0, 80);
      if (row.status && row.status.length > 40) row.status = row.status.slice(0, 40);
      row.number = String(row.number).slice(0, 40); row.rev = String(row.rev).slice(0, 10);
      row.data = { ...row.data, blackBullId: r.id };
      if (r.subId && dirId.get(r.subId)) row.company_id = dirId.get(r.subId);
      recs.push({ id: uuid(), org_id: orgId, project_id: pid, kind, ...row });
    });
  }
  result.records = await insertAll('pm_records', recs, log, 'Log records (submittals, RFIs, changes, transmittals, dailies, deficiencies, closeout)');

  // Schedule of values and pay applications.
  const sovId = new Map<string, string>();
  const sov = (d.sov ?? []).filter(inProj).map((s: Any, i: number) => {
    const id = uuid(); sovId.set(s.id, id);
    return { id, org_id: orgId, project_id: inProj(s), item: str(s.item) || String(i + 1).padStart(3, '0'),
      description: s.desc || s.description || '—', scheduled: num(s.scheduled) ?? 0, retainage: s.retainage !== false, sort: i + 1 };
  });
  result.sov = await insertAll('sov_lines', sov, log, 'Schedule of values lines');
  const pays = (d.payapps ?? []).filter(inProj).map((a: Any, i: number) => ({
    id: uuid(), org_id: orgId, project_id: inProj(a), number: parseInt(a.number, 10) || i + 1,
    period_from: dateOrNull(a.periodFrom), period_to: dateOrNull(a.periodTo),
    status: ['Draft', 'Submitted', 'Approved', 'Paid'].includes(a.status) ? a.status : 'Draft',
    retainage_pct: num(a.retainagePct) ?? 0.1, prev_payments: num(a.prevPayments) ?? 0,
    lines: (a.lines ?? []).filter((l: Any) => sovId.has(l.sovId)).map((l: Any) => ({ sov_id: sovId.get(l.sovId),
      prev_billed: num(l.prevBilled) ?? 0, this_period: num(l.thisPeriod) ?? 0, stored: num(l.stored) ?? 0, stored_prev: num(l.storedPrev) ?? 0 })) }));
  result.payapps = await insertAll('pay_apps', pays, log, 'Pay applications');

  // Crew, rates, timesheets, certified payroll.
  const empId = new Map<string, string>();
  const { data: haveEmp } = await supabase.from('employees').select('id,employee_no,name').eq('org_id', orgId);
  const empKey = new Map((haveEmp ?? []).map((e: Any) => [e.employee_no ? `#${e.employee_no}` : e.name, e.id as string]));
  const emps: Any[] = []; const rates: Any[] = [];
  for (const e of d.employees ?? []) {
    const k = e.employeeNo ? `#${e.employeeNo}` : e.name;
    if (empKey.has(k)) { empId.set(e.id, empKey.get(k)!); continue; }
    const id = uuid(); empId.set(e.id, id);
    emps.push({ id, org_id: orgId, employee_no: e.employeeNo || null, name: e.name || 'Employee', craft: e.craft || null,
      classification: e.classification || null, phone: e.phone || null, certs: e.certs || null, active: e.active !== false });
    rates.push({ employee_id: id, org_id: orgId, rate: num(e.rate) ?? 0, fringe: num(e.fringe) ?? 0, ot_mult: num(e.otMult) ?? 1.5 });
  }
  result.employees = await insertAll('employees', emps, log, 'Employees');
  await insertAll('employee_rates', rates, log, 'Wage rates');
  const tsId = new Map<string, string>(); const tsWeek = new Map<string, string>();
  const ts = (d.timesheets ?? []).filter(inProj).filter((t: Any) => dateOrNull(t.weekEnding)).map((t: Any) => {
    const id = uuid(); tsId.set(t.id, id); tsWeek.set(t.id, t.weekEnding);
    return { id, org_id: orgId, project_id: inProj(t), week_ending: dateOrNull(t.weekEnding), foreman: t.foreman || null,
      status: ['Draft', 'Submitted', 'Approved'].includes(t.status) ? t.status : 'Draft',
      rows: (t.rows ?? []).map((r: Any) => ({ ...r, empId: empId.get(r.empId) ?? r.empId })) };
  });
  result.timesheets = await insertAll('timesheets', ts, log, 'Crew timesheets');
  const cps = (d.certpayroll ?? []).filter(inProj).map((c: Any, i: number) => {
    const { id: _i, projectId: _p, timesheetId, number, status, rows, ...rest } = c;
    return { id: uuid(), org_id: orgId, project_id: inProj(c), timesheet_id: tsId.get(timesheetId) ?? null,
      number: parseInt(number, 10) || i + 1, week_ending: dateOrNull(tsWeek.get(timesheetId)) ?? dateOrNull(c.date) ?? new Date().toISOString().slice(0, 10),
      status: ['Draft', 'Ready', 'Submitted'].includes(status) ? status : 'Draft',
      data: { ...rest, rows: (rows ?? []).map((r: Any) => ({ ...r, empId: empId.get(r.empId) ?? r.empId })) } };
  });
  result.certpayroll = await insertAll('cert_payrolls', cps, log, 'Certified payrolls');

  // Estimates (whole estimate model kept) and bid packages.
  const estStatus = (s: string) => ({ Review: 'In Review', 'In Review': 'In Review', Submitted: 'Submitted', Awarded: 'Won', Won: 'Won', Lost: 'Lost', Void: 'Void' } as Any)[s] ?? 'Draft';
  const ests = (d.estimates ?? []).filter((e: Any) => !e.projectId || inProj(e)).map((e: Any) => ({
    id: uuid(), org_id: orgId, project_id: e.projectId ? inProj(e) : null, name: e.name || 'Estimate', rev: str(e.rev) || '0',
    status: estStatus(e.status), base_bid: num(e.meta?.baseBid ?? e.bid) , model: e }));
  result.estimates = await insertAll('estimates', ests, log, 'Estimates');
  const bps = (d.bidpackages ?? []).filter(inProj).map((b: Any) => ({
    id: uuid(), org_id: orgId, project_id: inProj(b), market: b.data?.market || b.market || null, items: b.items ?? [],
    data: { data: b.data ?? {}, amendments: b.amendments ?? [], forms: b.forms ?? {}, notes: b.notes ?? '',
      files: (b.files ?? []).map((f: Any) => ({ name: f.name, size: f.size })) } }));
  result.bidpackages = await insertAll('bid_packages', bps, log, 'Bid packages');

  return { result, skipped };
}
