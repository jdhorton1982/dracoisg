import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorText, supabase, type OrgRole } from '../lib/supabase';
import { money, type PmRecord, type Project } from '../lib/pm';
import { CAT_LABEL, CATEGORIES, loadJobCost, type JobCost } from '../lib/jobcost';
import { Kpi, ProjectHeader, canManage } from '../components/PmParts';
import { Editor, Register, type Field, type Row } from '../components/Register';
import { openPdf } from '../lib/recordPdf';
import { jobCostPdf } from '../lib/businessPdf';

const CAT_OPTS = CATEGORIES.map((c) => ({ value: c, label: CAT_LABEL[c] }));
const BUDGET_FIELDS: Field[] = [
  { key: 'code', label: 'Cost code', required: true, placeholder: '03-100' },
  { key: 'description', label: 'Description', placeholder: 'Concrete footings' },
  { key: 'category', label: 'Category', type: 'select', options: CAT_OPTS, required: true },
  { key: 'budget', label: 'Budget', type: 'money' },
  { key: 'budget_hours', label: 'Budget hours', type: 'number', help: 'Labor lines: hours in the estimate' },
  { key: 'sort', label: 'Order', type: 'number', table: false },
];
const COST_FIELDS: Field[] = [
  { key: 'cost_date', label: 'Date', type: 'date', required: true },
  { key: 'code', label: 'Cost code', required: true },
  { key: 'category', label: 'Category', type: 'select', options: CAT_OPTS, required: true },
  { key: 'vendor', label: 'Vendor' },
  { key: 'reference', label: 'Invoice / ref' },
  { key: 'description', label: 'Description', type: 'textarea', table: false },
  { key: 'quantity', label: 'Qty', type: 'number', table: false },
  { key: 'amount', label: 'Amount', type: 'money', required: true },
];
type Tab = 'summary' | 'budget' | 'costs' | 'labor' | 'equipment';

/** Budget against committed and actual cost, by cost code, with the revenue side. */
export function JobCostPage({ p, recs, myRole }: { p: Project; recs: PmRecord[]; myRole: OrgRole | null }) {
  const [jc, setJc] = useState<JobCost | null>(null);
  const [tab, setTab] = useState<Tab>('summary');
  const [edit, setEdit] = useState<{ table: 'job_budget_lines' | 'job_costs'; row: Row } | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const mgr = canManage(myRole);
  const load = useCallback(async () => setJc(await loadJobCost(p.id, p.org_id, p.contract_amount, recs)), [p.id, p.org_id, p.contract_amount, recs]);
  useEffect(() => { load(); }, [load]);

  async function save(table: string, r: Row) {
    const { id, ...rest } = r;
    const res = id ? await supabase.from(table).update(rest).eq('id', id) : await supabase.from(table).insert({ ...rest, org_id: p.org_id, project_id: p.id });
    if (res.error) return errorText(res.error);
    setEdit(null); await load(); return null;
  }
  async function del(table: string, id: string) {
    const res = await supabase.from(table).delete().eq('id', id);
    if (res.error) return errorText(res.error);
    setEdit(null); await load(); return null;
  }
  async function fromSov() {
    setBusy(true); setMsg('');
    const { data } = await supabase.from('sov_lines').select('item,description,scheduled,sort').eq('project_id', p.id).order('sort');
    const have = new Set((jc?.budgetLines ?? []).map((b) => `${b.code}|${b.category}`));
    const ins = ((data ?? []) as { item: string; description: string; scheduled: number; sort: number }[])
      .filter((s) => !have.has(`${s.item}|other`))
      .map((s, i) => ({ org_id: p.org_id, project_id: p.id, code: s.item, description: s.description, category: 'other', budget: 0, sort: s.sort ?? i }));
    if (!ins.length) setMsg('No new schedule of values lines to copy.');
    else { const r = await supabase.from('job_budget_lines').insert(ins); setMsg(r.error ? errorText(r.error) : `Added ${ins.length} cost codes from the schedule of values. Enter a budget and category for each.`); }
    await load(); setBusy(false);
  }
  async function pdf() { if (!jc) return; setBusy(true); try { const o = await jobCostPdf(p, jc); openPdf(o.bytes, o.fileName); } catch (e) { setMsg(String(e)); } setBusy(false); }

  if (!mgr) return <div className="pm"><ProjectHeader p={p} title="Job cost" /><div className="card"><p style={{ margin: 0 }}>Job cost is visible to the project's managers.</p></div></div>;
  if (!jc) return <div className="pm"><ProjectHeader p={p} title="Job cost" /><p className="muted">Loading…</p></div>;
  const { totals: T, revenue: R } = jc;
  return (
    <div className="pm">
      <ProjectHeader p={p} title="Job cost">
        <button className="btn" disabled={busy} onClick={pdf}>PDF report</button>
        {tab === 'budget' && <button className="btn" disabled={busy} onClick={fromSov}>Copy codes from SOV</button>}
        {(tab === 'budget' || tab === 'summary') && <button className="btn primary" onClick={() => setEdit({ table: 'job_budget_lines', row: { category: 'labor', budget: 0, sort: (jc.budgetLines.length + 1) * 10 } })}>Add budget line</button>}
        {tab === 'costs' && <button className="btn primary" onClick={() => setEdit({ table: 'job_costs', row: { cost_date: new Date().toISOString().slice(0, 10), category: 'material' } })}>Add cost</button>}
      </ProjectHeader>
      {jc.error && <p className="error">{jc.error}</p>}
      {msg && <p className="info">{msg}</p>}
      <div className="kpis" style={{ margin: '12px 0' }}>
        <Kpi label="Budget" value={money(T.budget)} sub={`${jc.budgetLines.length} lines`} />
        <Kpi label="Committed" value={money(T.committed)} sub="Subcontracts and POs" />
        <Kpi label="Actual cost" value={money(T.actual)} sub={T.budget ? `${Math.round((T.actual / T.budget) * 100)}% of budget` : undefined} />
        <Kpi label="Projected cost" value={money(T.projected)} sub={`${T.variance < 0 ? 'Over' : 'Under'} budget ${money(Math.abs(T.variance))}`} warn={T.variance < 0} />
        <Kpi label="Projected margin" value={money(R.margin)} sub={R.marginPct == null ? 'Enter the contract amount' : `${R.marginPct.toFixed(1)}% of ${money(R.revised)}`} warn={R.margin < 0} />
      </div>
      <div className="reg-tabs">
        {([['summary', 'By cost code'], ['budget', 'Budget'], ['costs', 'Costs entered'], ['labor', 'Labor'], ['equipment', 'Equipment']] as [Tab, string][]).map(([k, l]) =>
          <button key={k} className={`btn sm${tab === k ? ' primary' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'summary' && (!jc.lines.length ? <div className="card"><p style={{ margin: 0 }}>No budget or cost on this job yet. Add budget lines by cost code, or <button className="link" onClick={() => setTab('budget')}>copy codes from the schedule of values</button>. Timesheets, subcontracts, purchase orders and equipment on this job add their cost here automatically.</p></div> : (
        <div className="pm-table card">
          <table>
            <thead><tr><th>Code</th><th>Description</th><th>Category</th><th className="num">Budget</th><th className="num">Committed</th><th className="num">Actual</th><th className="num">% spent</th><th className="num">Projected</th><th className="num">Variance</th></tr></thead>
            <tbody>{jc.lines.map((l) => (
              <tr key={`${l.code}|${l.category}`}>
                <td className="mono">{l.code}</td><td>{l.description || <span className="muted">—</span>}</td><td>{CAT_LABEL[l.category]}{l.hours ? <div className="small muted">{l.hours.toFixed(1)} h{l.budgetHours ? ` of ${l.budgetHours}` : ''}</div> : null}</td>
                <td className="num">{money(l.budget)}</td><td className="num">{l.committed ? money(l.committed) : '—'}</td><td className="num">{money(l.actual)}</td>
                <td className={`num${l.pctSpent != null && l.pctSpent > 100 ? ' neg' : ''}`}>{l.pctSpent == null ? (l.actual ? 'No budget' : '—') : `${Math.round(l.pctSpent)}%`}</td>
                <td className="num">{money(l.projected)}</td><td className={`num${l.variance < 0 ? ' neg' : ''}`}>{money(l.variance)}</td>
              </tr>))}</tbody>
            <tfoot><tr className="reg-sum"><td colSpan={3}>Total</td><td className="num">{money(T.budget)}</td><td className="num">{money(T.committed)}</td><td className="num">{money(T.actual)}</td>
              <td className="num">{T.budget ? `${Math.round((T.actual / T.budget) * 100)}%` : '—'}</td><td className="num">{money(T.projected)}</td><td className={`num${T.variance < 0 ? ' neg' : ''}`}>{money(T.variance)}</td></tr></tfoot>
          </table>
          <p className="small muted" style={{ margin: '8px 12px' }}>Projected cost is the larger of the budget and actual cost plus what is still open on subcontracts and POs.
            Revenue: contract {money(R.contract)} + approved changes {money(R.changes)} = {money(R.revised)}; billed to date {money(R.billed)} (latest pay application).</p>
        </div>))}

      {tab === 'budget' && <Register rows={jc.budgetLines as unknown as Row[]} fields={BUDGET_FIELDS} empty="No budget lines yet." onOpen={(r) => setEdit({ table: 'job_budget_lines', row: r })} />}
      {tab === 'costs' && <Register rows={jc.costs as unknown as Row[]} fields={COST_FIELDS} empty="Material, rental and other costs you enter by hand show here. Timesheets, sub invoices and equipment usage are added automatically." onOpen={(r) => setEdit({ table: 'job_costs', row: r })} />}
      {tab === 'labor' && <Register rows={jc.labor.map((x, i) => ({ id: String(i), ...x })) as Row[]} search={false} empty="No submitted or approved timesheets on this job yet."
        fields={[{ key: 'week', label: 'Week ending', type: 'date' }, { key: 'code', label: 'Cost code' }, { key: 'status', label: 'Timesheet' }, { key: 'hrs', label: 'Hours', type: 'number' }, { key: 'cost', label: 'Cost', type: 'money' }]} />}
      {tab === 'equipment' && <Register rows={jc.equipment.map((x, i) => ({ id: String(i), ...x })) as Row[]} search={false} empty={'No equipment usage logged on this job. Log usage in Equipment & Fleet.'}
        fields={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'unit', label: 'Unit' }, { key: 'code', label: 'Cost code' }, { key: 'cost', label: 'Cost', type: 'money' }]} />}
      {(tab === 'labor' || tab === 'equipment') && <p className="small muted">{tab === 'labor' ? <>Labor is costed from <Link to="../timesheets">crew timesheets</Link> at each person's rate plus fringe, overtime and per diem.</> : 'Usage is costed at the unit’s hourly or daily rate unless a cost is entered on the log.'}</p>}

      {edit && <Editor title={edit.row.id ? 'Edit' : edit.table === 'job_costs' ? 'Add cost' : 'Add budget line'} fields={edit.table === 'job_costs' ? COST_FIELDS : BUDGET_FIELDS} row={edit.row}
        onClose={() => setEdit(null)} onSave={(r) => save(edit.table, r)} onDelete={edit.row.id ? () => del(edit.table, edit.row.id!) : undefined} />}
    </div>
  );
}
