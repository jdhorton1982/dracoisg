import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { money, type Project } from '../lib/pm';
import { subCommitted, type SubChange, type SubInvoice, type Subcontract } from '../lib/jobcost';
import { Kpi, ProjectHeader, Status, canManage } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';
import { openPdf } from '../lib/recordPdf';
import { subcontractPdf } from '../lib/businessPdf';

export interface Company { id: string; company: string; type: string; contact: string | null; email: string | null; phone: string | null; trades: string | null }
export async function loadCompanies(orgId: string) {
  const { data } = await supabase.from('companies').select('id,company,type,contact,email,phone,trades').eq('org_id', orgId).order('company');
  return (data ?? []) as Company[];
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const soon = (d?: string | null) => !!d && d <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
const expired = (d?: string | null) => !!d && d < today();
const INS: [string, string][] = [['gl', 'General liability'], ['auto', 'Auto'], ['wc', 'Workers comp'], ['umbrella', 'Umbrella']];

function insFlag(s: Subcontract) {
  const ins = s.data.insurance ?? {};
  if (INS.some(([k]) => expired(ins[k]))) return 'expired';
  if (!INS.some(([k]) => ins[k])) return 'missing';
  if (INS.some(([k]) => soon(ins[k]))) return 'soon';
  return 'ok';
}

const subFields = (cos: Company[]): Field[] => [
  { key: 'number', label: 'Subcontract no.', required: true, placeholder: 'SC-001' },
  { key: 'company_id', label: 'Subcontractor', type: 'select', options: cos.map((c) => ({ value: c.id, label: c.company })), required: true, render: (r) => cos.find((c) => c.id === r.company_id)?.company ?? '—' },
  { key: 'scope', label: 'Scope of work', type: 'textarea' },
  { key: 'code', label: 'Cost code', placeholder: '26-000' },
  { key: 'status', label: 'Status', type: 'select', options: ['Draft', 'Out for signature', 'Executed', 'Complete', 'Void'], required: true, render: (r) => <Status s={String(r.status)} /> },
  { key: 'original_amount', label: 'Original amount', type: 'money', required: true },
  { key: 'retainage_pct', label: 'Retainage %', type: 'pct', table: false, help: 'e.g. 10' },
  { key: 'start_on', label: 'Start', type: 'date', table: false },
  { key: 'finish_on', label: 'Finish', type: 'date', table: false },
  { key: 'executed_on', label: 'Executed on', type: 'date', table: false },
];
const INV_FIELDS: Field[] = [
  { key: 'number', label: 'Pay app no.', type: 'number', required: true },
  { key: 'period_to', label: 'Period to', type: 'date' },
  { key: 'work_this_period', label: 'Work this period', type: 'money', required: true },
  { key: 'retainage_held', label: 'Retainage held', type: 'money' },
  { key: 'status', label: 'Status', type: 'select', options: ['Received', 'Approved', 'Paid', 'Rejected'], required: true, render: (r) => <Status s={String(r.status)} /> },
  { key: 'waiver', label: 'Lien waiver', type: 'select', options: ['None', 'Conditional', 'Unconditional', 'Final'], required: true },
  { key: 'paid_on', label: 'Paid on', type: 'date' },
  { key: 'notes', label: 'Notes', type: 'textarea', table: false },
];

/** Subcontracts on the job: value, insurance, changes, pay applications and lien waivers. */
export function SubcontractsPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const nav = useNavigate();
  const [subs, setSubs] = useState<Subcontract[] | null>(null); const [inv, setInv] = useState<SubInvoice[]>([]);
  const [cos, setCos] = useState<Company[]>([]); const [adding, setAdding] = useState(false); const [newCo, setNewCo] = useState(false);
  const mgr = canManage(myRole);
  const load = useCallback(async () => {
    const [s, i, c] = await Promise.all([supabase.from('subcontracts').select('*').eq('project_id', p.id).order('number'),
      supabase.from('sub_invoices').select('*').eq('project_id', p.id), loadCompanies(p.org_id)]);
    setSubs((s.data ?? []) as Subcontract[]); setInv((i.data ?? []) as SubInvoice[]); setCos(c);
  }, [p.id, p.org_id]);
  useEffect(() => { load(); }, [load]);
  if (!mgr) return <div className="pm"><ProjectHeader p={p} title="Subcontracts" /><div className="card"><p style={{ margin: 0 }}>Subcontracts are visible to the project's managers.</p></div></div>;
  const list = subs ?? [];
  const billed = (s: Subcontract) => inv.filter((i) => i.subcontract_id === s.id && (i.status === 'Approved' || i.status === 'Paid')).reduce((t, i) => t + Number(i.work_this_period), 0);
  const total = list.reduce((t, s) => t + subCommitted(s), 0), totalBilled = list.reduce((t, s) => t + billed(s), 0);
  const flags = list.filter((s) => s.status === 'Executed' && insFlag(s) !== 'ok').length;
  const waiting = inv.filter((i) => i.status === 'Received').length;
  const nextNo = `SC-${String(list.length + 1).padStart(3, '0')}`;
  const fields = subFields(cos);
  const rows = list.map((s) => ({ ...s, revised: subCommitted(s), billed: billed(s), ins: insFlag(s) })) as unknown as Row[];
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Subcontracts">
        <button className="btn" onClick={() => setNewCo(true)}>New subcontractor</button>
        <button className="btn primary" onClick={() => setAdding(true)}>New subcontract</button>
      </ProjectHeader>
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Subcontracts" value={String(list.filter((s) => s.status !== 'Void').length)} sub={`${list.filter((s) => s.status === 'Executed').length} executed`} />
        <Kpi label="Committed" value={money(total)} sub="Executed, with approved changes" />
        <Kpi label="Billed to date" value={money(totalBilled)} sub={total ? `${Math.round((totalBilled / total) * 100)}% of committed` : undefined} />
        <Kpi label="Pay apps to review" value={String(waiting)} warn={waiting > 0} />
        <Kpi label="Insurance issues" value={String(flags)} sub="Expired, expiring or missing" warn={flags > 0} />
      </div>
      {subs === null ? <p className="muted">Loading…</p> : <Register rows={rows} empty="No subcontracts on this job yet." onOpen={(r) => nav(String(r.id))}
        rowClass={(r) => (r.ins === 'expired' ? 'late' : '')}
        fields={[...fields.filter((f) => ['number', 'company_id', 'status', 'code'].includes(f.key)),
          { key: 'revised', label: 'Revised amount', type: 'money' }, { key: 'billed', label: 'Billed', type: 'money' },
          { key: 'ins', label: 'Insurance', render: (r) => r.ins === 'ok' ? 'Current' : r.ins === 'missing' ? <span className="muted">Not entered</span> : <b className="warn-text">{r.ins === 'expired' ? 'Expired' : 'Expiring'}</b> }]} />}
      {adding && <Editor title="New subcontract" fields={fields} row={{ number: nextNo, status: 'Draft', retainage_pct: Number(p.retainage_pct ?? 0.1) * 100 }} onClose={() => setAdding(false)}
        onSave={async (r) => { const res = await supabase.from('subcontracts').insert({ ...r, retainage_pct: (Number(r.retainage_pct) || 0) / 100, org_id: p.org_id, project_id: p.id, data: {} }).select('id').single();
          if (res.error) return errorText(res.error); setAdding(false); nav(res.data.id); return null; }} />}
      {newCo && <CompanyEditor orgId={p.org_id} type="Subcontractor" onClose={() => setNewCo(false)} onSaved={() => { setNewCo(false); load(); }} />}
    </div>
  );
}

export const COMPANY_FIELDS: Field[] = [
  { key: 'company', label: 'Company', required: true },
  { key: 'type', label: 'Type', type: 'select', options: ['Client', 'Subcontractor', 'Supplier', 'Consultant', 'Inspection', 'Other'], required: true },
  { key: 'contact', label: 'Main contact' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
  { key: 'trades', label: 'Trades / what they supply', type: 'textarea' },
];
export function CompanyEditor({ orgId, type, row, onClose, onSaved, canDelete }: { orgId: string; type?: string; row?: Row; onClose: () => void; onSaved: () => void; canDelete?: boolean }) {
  return <Editor title={row?.id ? 'Edit company' : 'New company'} fields={COMPANY_FIELDS} row={row ?? { type: type ?? 'Subcontractor' }} onClose={onClose}
    onSave={async (r) => { const { id, ...rest } = r; const res = id ? await supabase.from('companies').update(rest).eq('id', id) : await supabase.from('companies').insert({ ...rest, org_id: orgId });
      if (res.error) return errorText(res.error); onSaved(); return null; }}
    onDelete={row?.id && canDelete ? async () => { const res = await supabase.from('companies').delete().eq('id', row.id!); if (res.error) return errorText(res.error); onSaved(); return null; } : undefined} />;
}

export function SubcontractPage({ p, myRole }: { p: Project; myRole: OrgRole | null }) {
  const { sid = '' } = useParams(); const nav = useNavigate();
  const [s, setS] = useState<Subcontract | null | undefined>(undefined); const [inv, setInv] = useState<SubInvoice[]>([]);
  const [cos, setCos] = useState<Company[]>([]); const [edit, setEdit] = useState(false); const [ie, setIe] = useState<Row | null>(null);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([supabase.from('subcontracts').select('*').eq('id', sid).maybeSingle(),
      supabase.from('sub_invoices').select('*').eq('subcontract_id', sid).order('number'), loadCompanies(p.org_id)]);
    setS((a.data as Subcontract) ?? null); setInv((b.data ?? []) as SubInvoice[]); setCos(c);
  }, [sid, p.org_id]);
  useEffect(() => { load(); }, [load]);
  const co = useMemo(() => cos.find((c) => c.id === s?.company_id), [cos, s]);
  if (!canManage(myRole)) return <div className="pm"><p>Subcontracts are visible to the project's managers.</p></div>;
  if (s === undefined) return <div className="pm muted">Loading…</div>;
  if (s === null) return <div className="pm"><p className="error">Subcontract not found.</p><Link to="..">Back</Link></div>;
  const ins = s.data.insurance ?? {}; const changes = s.data.changes ?? [];
  const approved = inv.filter((i) => i.status === 'Approved' || i.status === 'Paid');
  const billed = approved.reduce((t, i) => t + Number(i.work_this_period), 0), held = approved.reduce((t, i) => t + Number(i.retainage_held), 0);
  const revised = subCommitted(s) || Number(s.original_amount);
  const missingWaiver = inv.filter((i) => i.status === 'Paid' && i.waiver === 'None').length;
  async function saveData(data: Subcontract['data']) {
    const r = await supabase.from('subcontracts').update({ data }).eq('id', s!.id);
    if (r.error) setErr(errorText(r.error)); else { setErr(''); await load(); }
  }
  async function pdf() { try { const o = await subcontractPdf(p, s!, co?.company ?? '', inv); openPdf(o.bytes, o.fileName); } catch (e) { setErr(String(e)); } }
  return (
    <div className="pm">
      <ProjectHeader p={p} title={`Subcontract ${s.number}`}>
        <button className="btn" onClick={pdf}>PDF</button>
        <button className="btn" onClick={() => setEdit(true)}>Edit</button>
        <button className="btn primary" onClick={() => setIe({ number: inv.length + 1, status: 'Received', waiver: 'None', period_to: today() })}>Enter pay app</button>
      </ProjectHeader>
      <p className="muted"><Link to="..">All subcontracts</Link> · <b>{co?.company ?? 'No subcontractor'}</b>{co?.contact ? ` · ${co.contact}` : ''}{co?.phone ? ` · ${co.phone}` : ''} · <Status s={s.status} /></p>
      {s.scope && <p style={{ maxWidth: 780 }}>{s.scope}</p>}
      {(msg || err) && <p className={err ? 'error' : 'info'}>{err || msg}</p>}
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Original" value={money(Number(s.original_amount))} sub={`Retainage ${Math.round(Number(s.retainage_pct) * 100)}%`} />
        <Kpi label="Revised" value={money(revised)} sub={`${changes.filter((c) => c.status === 'Approved').length} approved changes`} />
        <Kpi label="Billed to date" value={money(billed)} sub={revised ? `${Math.round((billed / revised) * 100)}% complete` : undefined} />
        <Kpi label="Retainage held" value={money(held)} />
        <Kpi label="Balance to finish" value={money(revised - billed)} />
      </div>

      <div className="dash-row2">
        <section className="card">
          <h2>Insurance certificates</h2>
          <p className="small muted" style={{ marginTop: 0 }}>Expiry dates from the certificate of insurance. Expired or missing coverage is flagged on the subcontract list.</p>
          <div className="reg-form">{INS.map(([k, l]) => (
            <label key={k}><span>{l} expires</span>
              <input type="date" defaultValue={ins[k] ?? ''} onBlur={(e) => { if ((e.target.value || '') !== (ins[k] ?? '')) saveData({ ...s.data, insurance: { ...ins, [k]: e.target.value } }); }} />
              {expired(ins[k]) ? <small className="warn-text">Expired</small> : soon(ins[k]) ? <small className="warn-text">Expires within 30 days</small> : null}</label>))}</div>
        </section>
        <section className="card">
          <div className="row between"><h2 style={{ margin: 0 }}>Change orders</h2>
            <button className="btn sm" onClick={() => saveData({ ...s.data, changes: [...changes, { no: `CO-${changes.length + 1}`, description: '', amount: 0, status: 'Pending' }] })}>Add</button></div>
          {!changes.length ? <p className="muted small">No change orders on this subcontract.</p> : (
            <table className="roll-table"><tbody>{changes.map((c, i) => <ChangeRow key={i} c={c} onChange={(n) => saveData({ ...s.data, changes: changes.map((x, j) => j === i ? n : x) })}
              onRemove={() => saveData({ ...s.data, changes: changes.filter((_, j) => j !== i) })} />)}</tbody></table>)}
        </section>
      </div>

      <h2 style={{ marginTop: 18 }}>Pay applications {missingWaiver > 0 && <span className="warn-text small">· {missingWaiver} paid without a lien waiver</span>}</h2>
      <Register rows={inv as unknown as Row[]} fields={INV_FIELDS} search={false} empty="No pay applications from this subcontractor yet." onOpen={(r) => setIe(r)}
        rowClass={(r) => (r.status === 'Paid' && r.waiver === 'None' ? 'late' : '')} />
      <p className="small muted">Approved and paid pay applications count as actual cost in <Link to="../../jobcost">job cost</Link>.</p>

      {edit && <Editor title={`Edit ${s.number}`} fields={subFields(cos)} row={{ ...s, retainage_pct: Number(s.retainage_pct) * 100 } as unknown as Row} onClose={() => setEdit(false)}
        onSave={async (r) => { const { id, ...rest } = r; delete (rest as Record<string, unknown>).data;
          const res = await supabase.from('subcontracts').update({ ...rest, retainage_pct: (Number(rest.retainage_pct) || 0) / 100 }).eq('id', id);
          if (res.error) return errorText(res.error); setEdit(false); setMsg('Saved.'); await load(); return null; }}
        onDelete={async () => { const res = await supabase.from('subcontracts').delete().eq('id', s.id); if (res.error) return errorText(res.error); nav('..'); return null; }} />}
      {ie && <Editor title={ie.id ? `Pay app ${ie.number}` : 'Enter pay application'} fields={INV_FIELDS} row={ie} onClose={() => setIe(null)}
        onSave={async (r) => { const { id, ...rest } = r;
          if (!id && rest.retainage_held == null) rest.retainage_held = Math.round(Number(rest.work_this_period) * Number(s.retainage_pct) * 100) / 100;
          const res = id ? await supabase.from('sub_invoices').update(rest).eq('id', id) : await supabase.from('sub_invoices').insert({ ...rest, subcontract_id: s.id, org_id: p.org_id, project_id: p.id });
          if (res.error) return errorText(res.error); setIe(null); await load(); return null; }}
        onDelete={ie.id ? async () => { const res = await supabase.from('sub_invoices').delete().eq('id', ie.id!); if (res.error) return errorText(res.error); setIe(null); await load(); return null; } : undefined} />}
    </div>
  );
}

function ChangeRow({ c, onChange, onRemove }: { c: SubChange; onChange: (c: SubChange) => void; onRemove: () => void }) {
  const [v, setV] = useState(c);
  const commit = (n: SubChange) => { if (JSON.stringify(n) !== JSON.stringify(c)) onChange(n); };
  return (
    <tr>
      <td style={{ width: 70 }}><input value={v.no} onChange={(e) => setV({ ...v, no: e.target.value })} onBlur={() => commit(v)} aria-label="Change number" /></td>
      <td><input value={v.description} placeholder="Description" onChange={(e) => setV({ ...v, description: e.target.value })} onBlur={() => commit(v)} aria-label="Description" /></td>
      <td style={{ width: 120 }}><input inputMode="decimal" value={String(v.amount)} onChange={(e) => setV({ ...v, amount: e.target.value as unknown as number })} onBlur={() => commit({ ...v, amount: Number(String(v.amount).replace(/[$,]/g, '')) || 0 })} aria-label="Amount" /></td>
      <td style={{ width: 120 }}><select value={v.status} onChange={(e) => { const n = { ...v, status: e.target.value as SubChange['status'] }; setV(n); commit(n); }} aria-label="Status">
        {['Pending', 'Approved', 'Rejected'].map((x) => <option key={x}>{x}</option>)}</select></td>
      <td style={{ width: 30 }}><button className="link danger" onClick={onRemove} aria-label="Remove">✕</button></td>
    </tr>
  );
}

