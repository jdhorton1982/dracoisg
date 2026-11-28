import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { fdate } from '../lib/pm';
import { Kpi, canManage, canWrite } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';
import type { Employee } from '../lib/payroll';

interface Rec { id: string; employee_id: string; course: string; kind: string; provider: string | null; cert_no: string | null; completed_on: string | null; expires_on: string | null; notes: string | null }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const in30 = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
const state = (r: Rec) => !r.expires_on ? 'No expiry' : r.expires_on < today() ? 'Expired' : r.expires_on <= in30() ? 'Expiring' : 'Current';
const COMMON = ['OSHA 10', 'OSHA 30', 'First Aid / CPR', 'Forklift operator', 'Aerial lift', 'Rigging & signaling', 'Confined space entry', 'Fall protection', 'H2S', 'TWIC',
  'Welder qualification', 'CWI', 'NFPA 70E', 'Scaffold user', 'Hazwoper 40', 'Drug & alcohol test', 'Respirator fit test', 'CDL'];

/** Certifications and training for the crew, with expiry dates. */
export function TrainingPage({ orgId, myRole }: { orgId: string; myRole: OrgRole | null }) {
  const [recs, setRecs] = useState<Rec[] | null>(null); const [emps, setEmps] = useState<Employee[]>([]);
  const [who, setWho] = useState(''); const [only, setOnly] = useState(''); const [edit, setEdit] = useState<Row | null>(null);
  const write = canWrite(myRole), mgr = canManage(myRole);
  const load = useCallback(async () => {
    const [r, e] = await Promise.all([supabase.from('training_records').select('*').eq('org_id', orgId).order('expires_on', { nullsFirst: false }),
      supabase.from('employees').select('*').eq('org_id', orgId).order('name')]);
    setRecs((r.data ?? []) as Rec[]); setEmps((e.data ?? []) as Employee[]);
  }, [orgId]);
  useEffect(() => { load(); }, [load]);
  const list = recs ?? [];
  const name = (id: string) => emps.find((e) => e.id === id)?.name ?? '—';
  const fields: Field[] = useMemo(() => [
    { key: 'employee_id', label: 'Person', type: 'select', required: true, options: emps.filter((e) => e.active).map((e) => ({ value: e.id, label: e.name })), render: (r) => name(String(r.employee_id)) },
    { key: 'course', label: 'Certification / course', required: true, help: `Common: ${COMMON.slice(0, 8).join(', ')}…` },
    { key: 'kind', label: 'Type', type: 'select', options: ['Certification', 'Training', 'Qualification', 'License', 'Medical'], required: true },
    { key: 'provider', label: 'Provider' }, { key: 'cert_no', label: 'Card / cert no.' },
    { key: 'completed_on', label: 'Completed', type: 'date' }, { key: 'expires_on', label: 'Expires', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'textarea', table: false },
  ], [emps]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = list.filter((r) => (!who || r.employee_id === who) && (!only || state(r) === only || (only === 'attention' && ['Expired', 'Expiring'].includes(state(r)))));
  const expired = list.filter((r) => state(r) === 'Expired').length, expiring = list.filter((r) => state(r) === 'Expiring').length;
  const people = new Set(list.map((r) => r.employee_id)).size;

  async function save(r: Row) {
    const { id, ...rest } = r;
    const res = id ? await supabase.from('training_records').update(rest).eq('id', id) : await supabase.from('training_records').insert({ ...rest, org_id: orgId });
    if (res.error) return errorText(res.error); setEdit(null); await load(); return null;
  }
  return (
    <div className="pm">
      <header className="pm-head"><div><span className="pm-crumb"><Link to="../crew">Crew</Link></span><h1>Training &amp; certifications</h1></div>
        <div className="row">{write && <button className="btn primary" disabled={!emps.length} onClick={() => setEdit({ kind: 'Certification', employee_id: who || undefined })}>Add record</button>}</div></header>
      {!emps.length && <div className="card"><p style={{ margin: 0 }}>Add your crew first in <Link to="../crew">Crew</Link>; training records belong to a person.</p></div>}
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Records" value={String(list.length)} sub={`${people} of ${emps.filter((e) => e.active).length} people`} />
        <Kpi label="Expired" value={String(expired)} warn={expired > 0} />
        <Kpi label="Expiring in 30 days" value={String(expiring)} warn={expiring > 0} />
      </div>
      <div className="pm-toolbar">
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person"><option value="">Everyone</option>{emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Status"><option value="">All</option><option value="attention">Expired or expiring</option><option>Expired</option><option>Expiring</option><option>Current</option></select>
      </div>
      {recs === null ? <p className="muted">Loading…</p> : <Register rows={shown.map((r) => ({ ...r, st: state(r) })) as unknown as Row[]} empty="No training records match." onOpen={(r) => setEdit(r)}
        rowClass={(r) => (r.st === 'Expired' ? 'late' : '')}
        fields={[...fields.filter((f) => f.table !== false), { key: 'st', label: 'Status', render: (r) => r.st === 'Expired' || r.st === 'Expiring' ? <b className="warn-text">{String(r.st)}{r.st === 'Expiring' ? ` ${fdate(String(r.expires_on))}` : ''}</b> : String(r.st) }]} />}
      {edit && <Editor title={edit.id ? 'Training record' : 'Add training record'} fields={fields} row={edit} onClose={() => setEdit(null)} onSave={save} readOnly={!write}
        onDelete={edit.id && mgr ? async () => { const r = await supabase.from('training_records').delete().eq('id', edit.id!); if (r.error) return errorText(r.error); setEdit(null); await load(); return null; } : undefined} />}
    </div>
  );
}
