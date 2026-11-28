// Job costing: budget against committed and actual cost, by cost code and
// category, from everything Draco already records on the job.
//   budget     job_budget_lines
//   committed  executed subcontracts (+ approved changes) and issued purchase orders
//   actual     approved/submitted timesheets (labor at rate + fringe, OT, per diem),
//              approved/paid sub invoices, equipment usage on the job, and costs entered by hand
//   projected  the larger of budget and (actual + what is still open on commitments)
import { supabase } from './supabase';
import { loadCrew, tsCalc, type Timesheet } from './payroll';
import { payAppCalc, type PayApp, type SovLine, type PmRecord } from './pm';

export const CATEGORIES = ['labor', 'material', 'equipment', 'subcontract', 'other'] as const;
export type Category = typeof CATEGORIES[number];
export const CAT_LABEL: Record<Category, string> = { labor: 'Labor', material: 'Material', equipment: 'Equipment', subcontract: 'Subcontract', other: 'Other' };

export interface BudgetLine { id: string; project_id: string; code: string; description: string; category: Category; budget: number; budget_hours: number | null; sort: number }
export interface CostRow { id: string; project_id: string; code: string; category: Category; cost_date: string; vendor: string | null; reference: string | null; description: string | null; quantity: number | null; amount: number }
export interface SubChange { no: string; description: string; amount: number; status: 'Pending' | 'Approved' | 'Rejected' }
export interface Subcontract {
  id: string; project_id: string; company_id: string | null; number: string; scope: string; code: string | null;
  status: 'Draft' | 'Out for signature' | 'Executed' | 'Complete' | 'Void'; original_amount: number; retainage_pct: number;
  start_on: string | null; finish_on: string | null; executed_on: string | null;
  data: { insurance?: Record<string, string>; changes?: SubChange[]; contact?: string };
}
export interface SubInvoice { id: string; subcontract_id: string; number: number; period_to: string | null; work_this_period: number; retainage_held: number;
  status: 'Received' | 'Approved' | 'Paid' | 'Rejected'; waiver: 'None' | 'Conditional' | 'Unconditional' | 'Final'; paid_on: string | null; notes: string | null }
export interface PoLine { item?: string; description: string; qty: number; unit?: string; unit_price: number }
export interface PurchaseOrder { id: string; project_id: string; company_id: string | null; number: string; vendor: string | null; code: string | null;
  status: 'Draft' | 'Issued' | 'Partly received' | 'Received' | 'Closed' | 'Void'; issued_on: string | null; need_by: string | null; ship_to: string | null;
  lines: PoLine[]; tax: number; freight: number; notes: string | null }

const N = (v: unknown) => { const x = Number(v); return isNaN(x) ? 0 : x; };
export const subCommitted = (s: Subcontract) => s.status === 'Draft' || s.status === 'Void' ? 0
  : N(s.original_amount) + (s.data.changes ?? []).filter((c) => c.status === 'Approved').reduce((t, c) => t + N(c.amount), 0);
export const poTotal = (p: PurchaseOrder) => p.lines.reduce((t, l) => t + N(l.qty) * N(l.unit_price), 0) + N(p.tax) + N(p.freight);
export const poCommitted = (p: PurchaseOrder) => (p.status === 'Draft' || p.status === 'Void' ? 0 : poTotal(p));

export interface CodeLine {
  code: string; category: Category; description: string; budget: number; budgetHours: number | null;
  committed: number; actual: number; hours: number; openCommitted: number; projected: number; variance: number; pctSpent: number | null;
}
export interface JobCost {
  lines: CodeLine[]; budgetLines: BudgetLine[]; costs: CostRow[]; subs: Subcontract[]; invoices: SubInvoice[]; pos: PurchaseOrder[];
  labor: { week: string; code: string; hrs: number; cost: number; status: string }[];
  equipment: { date: string; unit: string; code: string; cost: number }[];
  totals: { budget: number; committed: number; actual: number; projected: number; variance: number };
  revenue: { contract: number; changes: number; revised: number; billed: number; retainage: number; margin: number; marginPct: number | null };
  error?: string;
}

export async function loadJobCost(projectId: string, orgId: string, contract: number | null, pm: PmRecord[]): Promise<JobCost> {
  const [b, c, s, inv, po, ts, eq, sov, pa, crew] = await Promise.all([
    supabase.from('job_budget_lines').select('*').eq('project_id', projectId).order('sort').order('code'),
    supabase.from('job_costs').select('*').eq('project_id', projectId).order('cost_date', { ascending: false }),
    supabase.from('subcontracts').select('*').eq('project_id', projectId).order('number'),
    supabase.from('sub_invoices').select('*').eq('project_id', projectId).order('number'),
    supabase.from('purchase_orders').select('*').eq('project_id', projectId).order('number'),
    supabase.from('timesheets').select('*').eq('project_id', projectId).in('status', ['Submitted', 'Approved']),
    supabase.from('equipment_logs').select('log_date,hours,days,cost,cost_code,kind,equipment(unit_no,rate_hour,rate_day)').eq('project_id', projectId).eq('kind', 'Usage'),
    supabase.from('sov_lines').select('*').eq('project_id', projectId).order('sort'),
    supabase.from('pay_apps').select('*').eq('project_id', projectId).order('number', { ascending: false }).limit(1),
    loadCrew(orgId),
  ]);
  const err = [b, c, s, inv, po].map((x) => x.error?.message).find(Boolean);
  const budgetLines = (b.data ?? []) as BudgetLine[]; const costs = (c.data ?? []) as CostRow[];
  const subs = (s.data ?? []) as Subcontract[]; const invoices = (inv.data ?? []) as SubInvoice[]; const pos = (po.data ?? []) as PurchaseOrder[];

  const map = new Map<string, CodeLine>();
  const line = (code: string, category: Category, description = '') => {
    const k = `${code}|${category}`;
    let l = map.get(k);
    if (!l) { l = { code, category, description, budget: 0, budgetHours: null, committed: 0, actual: 0, hours: 0, openCommitted: 0, projected: 0, variance: 0, pctSpent: null }; map.set(k, l); }
    if (description && !l.description) l.description = description;
    return l;
  };
  for (const x of budgetLines) { const l = line(x.code, x.category, x.description); l.budget += N(x.budget); if (x.budget_hours != null) l.budgetHours = (l.budgetHours ?? 0) + N(x.budget_hours); }
  for (const x of costs) line(x.code, x.category).actual += N(x.amount);

  // Labor from timesheets, costed at the crew's rates.
  const labor: JobCost['labor'] = [];
  for (const t of (ts.data ?? []) as Timesheet[]) {
    const r = tsCalc(t, crew.empMap, crew.rates);
    for (const [code, v] of Object.entries(r.byCode)) {
      const l = line(code === '—' ? 'UNCODED' : code, 'labor'); l.actual += v.cost; l.hours += v.hrs;
      labor.push({ week: t.week_ending, code, hrs: v.hrs, cost: v.cost, status: t.status });
    }
  }
  // Subcontracts: committed; approved and paid invoices are actual.
  for (const x of subs) {
    const code = x.code || x.number; const com = subCommitted(x); if (!com) continue;
    const l = line(code, 'subcontract', x.scope); l.committed += com;
    const billed = invoices.filter((i) => i.subcontract_id === x.id && (i.status === 'Approved' || i.status === 'Paid')).reduce((t, i) => t + N(i.work_this_period), 0);
    l.actual += billed; l.openCommitted += Math.max(0, com - billed);
  }
  // Purchase orders: committed; matching material costs entered by hand count against them.
  for (const x of pos) {
    const com = poCommitted(x); if (!com) continue;
    const l = line(x.code || 'MATERIAL', 'material', x.vendor ?? ''); l.committed += com;
  }
  for (const l of map.values()) if (l.category === 'material' && l.committed) l.openCommitted = Math.max(0, l.committed - l.actual);
  // Equipment used on the job.
  const equipment: JobCost['equipment'] = [];
  type Eq = { log_date: string; hours: number | null; days: number | null; cost: number | null; cost_code: string | null; equipment: { unit_no: string; rate_hour: number | null; rate_day: number | null } | null };
  for (const x of (eq.data ?? []) as unknown as Eq[]) {
    const cost = x.cost != null ? N(x.cost) : N(x.hours) * N(x.equipment?.rate_hour) + N(x.days) * N(x.equipment?.rate_day);
    if (!cost) continue;
    const code = x.cost_code || 'EQUIPMENT'; line(code, 'equipment').actual += cost;
    equipment.push({ date: x.log_date, unit: x.equipment?.unit_no ?? '', code, cost });
  }

  const lines = [...map.values()].map((l) => {
    const projected = Math.max(l.budget, l.actual + l.openCommitted);
    return { ...l, projected, variance: l.budget - projected, pctSpent: l.budget ? (l.actual / l.budget) * 100 : null };
  }).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }) || CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
  const t = (f: (x: CodeLine) => number) => lines.reduce((s2, x) => s2 + f(x), 0);
  const totals = { budget: t((x) => x.budget), committed: t((x) => x.committed), actual: t((x) => x.actual), projected: t((x) => x.projected), variance: t((x) => x.variance) };

  const changes = pm.filter((r) => r.kind === 'change' && ['Approved', 'Executed'].includes(r.status)).reduce((s2, r) => s2 + N(r.amount), 0);
  const revised = N(contract) + changes;
  const app = (pa.data ?? [])[0] as PayApp | undefined;
  const calc = app ? payAppCalc(app, (sov.data ?? []) as SovLine[]) : null;
  const margin = revised - totals.projected;
  return { lines, budgetLines, costs, subs, invoices, pos, labor, equipment, totals,
    revenue: { contract: N(contract), changes, revised, billed: calc?.total ?? 0, retainage: calc?.retainage ?? 0, margin, marginPct: revised ? (margin / revised) * 100 : null },
    error: err };
}
