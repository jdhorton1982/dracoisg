import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate, money } from '../lib/pm';
import { Kpi, canManage, canWrite } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';

interface Unit {
  id: string; unit_no: string; description: string; category: string | null; make: string | null; model: string | null; year: number | null;
  serial_no: string | null; plate: string | null; ownership: string; status: string; project_id: string | null; rate_hour: number | null; rate_day: number | null;
  meter: number | null; service_every: number | null; last_service_meter: number | null; inspection_due: string | null; registration_due: string | null;
}
interface Log { id: string; equipment_id: string; project_id: string | null; log_date: string; kind: string; hours: number | null; days: number | null; meter: number | null;
  cost_code: string | null; cost: number | null; result: string | null; operator: string | null; notes: string | null }
interface Proj { id: string; name: string; number: string | null }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const within = (d: string | null, n: number) => !!d && d <= new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

function serviceDue(u: Unit) {
  if (u.service_every && u.meter != null) { const left = Number(u.last_service_meter ?? 0) + Number(u.service_every) - Number(u.meter); if (left <= 0) return 'Service overdue'; if (left <= Number(u.service_every) * 0.1) return `Service in ${Math.round(left)} h`; }
  if (u.inspection_due && u.inspection_due < today()) return 'Inspection overdue';
  if (within(u.inspection_due, 14)) return `Inspection ${fdate(u.inspection_due)}`;
  if (u.registration_due && u.registration_due < today()) return 'Registration expired';
  if (within(u.registration_due, 30)) return `Registration ${fdate(u.registration_due)}`;
  return '';
}

const unitFields = (projects: Proj[]): Field[] => [
  { key: 'unit_no', label: 'Unit no.', required: true, placeholder: 'EX-12' },
  { key: 'description', label: 'Description', required: true, placeholder: 'Cat 320 excavator' },
  { key: 'category', label: 'Category', type: 'select', options: ['Excavator', 'Dozer', 'Loader', 'Backhoe', 'Crane', 'Lift', 'Forklift', 'Welder', 'Generator', 'Compressor', 'Truck', 'Trailer', 'Pickup', 'Light tower', 'Pump', 'Small tool', 'Other'] },
  { key: 'status', label: 'Status', type: 'select', options: ['Available', 'On job', 'Down', 'In shop', 'Off rent', 'Sold'], required: true },
  { key: 'project_id', label: 'Assigned to', type: 'select', options: projects.map((p) => ({ value: p.id, label: `${p.number ? `${p.number} · ` : ''}${p.name}` })),
    render: (r) => { const p = projects.find((x) => x.id === r.project_id); return p ? (p.number || p.name) : <span className="muted">Yard</span>; } },
  { key: 'ownership', label: 'Ownership', type: 'select', options: ['Owned', 'Leased', 'Rented'], required: true, table: false },
  { key: 'make', label: 'Make', table: false }, { key: 'model', label: 'Model', table: false }, { key: 'year', label: 'Year', type: 'number', table: false },
  { key: 'serial_no', label: 'Serial / VIN', table: false }, { key: 'plate', label: 'Plate', table: false },
  { key: 'rate_hour', label: 'Rate per hour', type: 'money', table: false, help: 'Charged to job cost for usage' },
  { key: 'rate_day', label: 'Rate per day', type: 'money', table: false },
  { key: 'meter', label: 'Hour meter / miles', type: 'number' },
  { key: 'service_every', label: 'Service every (hours)', type: 'number', table: false },
  { key: 'last_service_meter', label: 'Meter at last service', type: 'number', table: false },
  { key: 'inspection_due', label: 'Next inspection', type: 'date', table: false },
  { key: 'registration_due', label: 'Registration due', type: 'date', table: false },
];
const logFields = (projects: Proj[]): Field[] => [
  { key: 'log_date', label: 'Date', type: 'date', required: true },
  { key: 'kind', label: 'Entry', type: 'select', options: ['Usage', 'Inspection', 'Service', 'Repair', 'Fuel'], required: true },
  { key: 'project_id', label: 'Job', type: 'select', options: projects.map((p) => ({ value: p.id, label: `${p.number ? `${p.number} · ` : ''}${p.name}` })), render: (r) => projects.find((x) => x.id === r.project_id)?.number ?? '—' },
  { key: 'hours', label: 'Hours', type: 'number' }, { key: 'days', label: 'Days', type: 'number', table: false },
  { key: 'meter', label: 'Meter reading', type: 'number' },
  { key: 'cost_code', label: 'Cost code', table: false },
  { key: 'result', label: 'Inspection result', type: 'select', options: ['Pass', 'Fail', 'Needs repair'] },
  { key: 'cost', label: 'Cost', type: 'money', help: 'Leave blank on usage to cost it at the unit’s rate' },
  { key: 'operator', label: 'Operator', table: false },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

/** Equipment & fleet: the units, where they are, what they cost the job, and what's due. */
export function EquipmentPage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const [units, setUnits] = useState<Unit[] | null>(null); const [logs, setLogs] = useState<Log[]>([]); const [projects, setProjects] = useState<Proj[]>([]);
  const [open, setOpen] = useState<Unit | null>(null); const [edit, setEdit] = useState<Row | null>(null); const [le, setLe] = useState<Row | null>(null);
  const write = canWrite(myRole), mgr = canManage(myRole);
  const load = useCallback(async () => {
    const [u, l, p] = await Promise.all([supabase.from('equipment').select('*').eq('org_id', orgId).order('unit_no'),
      supabase.from('equipment_logs').select('*').eq('org_id', orgId).order('log_date', { ascending: false }).limit(3000),
      supabase.from('projects').select('id,name,number').eq('org_id', orgId).order('number', { ascending: false })]);
    const us = (u.data ?? []) as Unit[]; setUnits(us); setLogs((l.data ?? []) as Log[]); setProjects((p.data ?? []) as Proj[]);
    setOpen((o) => (o ? us.find((x) => x.id === o.id) ?? null : null));
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const list = units ?? [];
  const due = list.filter((u) => serviceDue(u));
  const month = new Date().toISOString().slice(0, 7);
  const monthHours = logs.filter((l) => l.kind === 'Usage' && l.log_date.startsWith(month)).reduce((t, l) => t + Number(l.hours ?? 0), 0);
  const uf = useMemo(() => unitFields(projects), [projects]); const lf = useMemo(() => logFields(projects), [projects]);

  async function saveUnit(r: Row) {
    const { id, ...rest } = r;
    if (rest.project_id && rest.status === 'Available') rest.status = 'On job';
    const res = id ? await supabase.from('equipment').update(rest).eq('id', id) : await supabase.from('equipment').insert({ ...rest, org_id: orgId });
    if (res.error) return errorText(res.error); setEdit(null); await load(); return null;
  }
  async function saveLog(r: Row) {
    const { id, ...rest } = r;
    const res = id ? await supabase.from('equipment_logs').update(rest).eq('id', id) : await supabase.from('equipment_logs').insert({ ...rest, equipment_id: open!.id, org_id: orgId });
    if (res.error) return errorText(res.error);
    // A higher meter reading moves the unit's meter; a service resets the service interval.
    const patch: Record<string, unknown> = {};
    if (rest.meter != null && Number(rest.meter) > Number(open!.meter ?? 0)) patch.meter = rest.meter;
    if (rest.kind === 'Service' && rest.meter != null) patch.last_service_meter = rest.meter;
    if (rest.kind === 'Inspection' && rest.result && rest.result !== 'Pass') patch.status = 'Down';
    if (Object.keys(patch).length) await supabase.from('equipment').update(patch).eq('id', open!.id);
    setLe(null); await load(); return null;
  }

  return (
    <div className="pm">
      <header className="pm-head"><div><span className="pm-crumb"><Link to="..">Projects</Link></span><h1>Equipment &amp; fleet</h1></div>
        <div className="row">{write && <button className="btn primary" onClick={() => setEdit({ status: 'Available', ownership: 'Owned' })}>Add unit</button>}</div></header>
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Units" value={String(list.filter((u) => u.status !== 'Sold').length)} sub={`${list.filter((u) => u.status === 'On job').length} on jobs`} />
        <Kpi label="Down or in shop" value={String(list.filter((u) => u.status === 'Down' || u.status === 'In shop').length)} warn={list.some((u) => u.status === 'Down')} />
        <Kpi label="Service or inspection due" value={String(due.length)} warn={due.length > 0} />
        <Kpi label="Hours this month" value={monthHours.toFixed(0)} sub="From usage logs" />
      </div>
      {units === null ? <p className="muted">Loading…</p> : <Register rows={list.map((u) => ({ ...u, due: serviceDue(u) })) as unknown as Row[]} empty="No equipment yet. Add your first unit."
        onOpen={(r) => setOpen(list.find((x) => x.id === r.id)!)} rowClass={(r) => (/overdue|expired/i.test(String(r.due)) || r.status === 'Down' ? 'late' : '')}
        fields={[...uf.filter((f) => f.table !== false), { key: 'due', label: 'Due', render: (r) => r.due ? <b className="warn-text">{String(r.due)}</b> : <span className="muted">—</span> }]} />}

      {open && <section className="card" style={{ marginTop: 16 }}>
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div><h2 style={{ margin: 0 }}>{open.unit_no} · {open.description}</h2>
            <span className="small muted">{[open.year, open.make, open.model].filter(Boolean).join(' ')}{open.serial_no ? ` · S/N ${open.serial_no}` : ''} · {open.ownership} · {open.status}
              {open.rate_hour ? ` · ${money(open.rate_hour, 2)}/h` : ''}{open.rate_day ? ` · ${money(open.rate_day, 2)}/day` : ''}</span></div>
          <div className="row">{write && <button className="btn" onClick={() => setEdit(open as unknown as Row)}>Edit unit</button>}
            {write && <button className="btn primary" onClick={() => setLe({ log_date: today(), kind: 'Usage', project_id: open.project_id, meter: open.meter })}>Log entry</button>}
            <button className="btn" onClick={() => setOpen(null)}>Close</button></div>
        </div>
        <h3 style={{ margin: '14px 0 6px' }}>History</h3>
        <Register rows={logs.filter((l) => l.equipment_id === open.id) as unknown as Row[]} fields={lf} search={false} empty="No usage, inspections or service logged yet." onOpen={(r) => setLe(r)}
          rowClass={(r) => (r.result && r.result !== 'Pass' ? 'late' : '')} />
      </section>}

      {edit && <Editor title={edit.id ? `Edit ${edit.unit_no}` : 'Add unit'} fields={uf} row={edit} onClose={() => setEdit(null)} onSave={saveUnit} readOnly={!write}
        onDelete={edit.id && mgr ? async () => { const r = await supabase.from('equipment').delete().eq('id', edit.id!); if (r.error) return errorText(r.error); setEdit(null); setOpen(null); await load(); return null; } : undefined} />}
      {le && open && <Editor title={le.id ? 'Log entry' : `Log entry · ${open.unit_no}`} fields={lf} row={le} onClose={() => setLe(null)} onSave={saveLog} readOnly={!write}
        onDelete={le.id && mgr ? async () => { const r = await supabase.from('equipment_logs').delete().eq('id', le.id!); if (r.error) return errorText(r.error); setLe(null); await load(); return null; } : undefined} />}
    </div>
  );
}
