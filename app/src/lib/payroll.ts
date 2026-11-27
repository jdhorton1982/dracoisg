// Crew timesheets and certified payroll (WH-347), carried over from Black Bull's
// timesheets.js and certpayroll.js. Same math: straight time at base + fringe,
// overtime at base × OT multiplier, per diem per day worked, FICA 7.65% unless
// entered.
import { supabase } from './supabase';

export interface Employee {
  id: string; org_id: string; employee_no: string | null; name: string; craft: string | null;
  classification: string | null; phone: string | null; certs: string | null; active: boolean;
}
export interface Rate { employee_id: string; rate: number; fringe: number; ot_mult: number }
export interface TsRow { empId: string; code: string; st: number[]; ot: number[]; perDiem: number; note?: string; rate?: number }
export interface Timesheet {
  id: string; org_id: string; project_id: string; week_ending: string; foreman: string | null;
  status: 'Draft' | 'Submitted' | 'Approved'; rows: TsRow[]; approved_at: string | null;
}
export interface CpRow { empId: string; fed?: string; fica?: string; other?: string; base?: string; fringe?: string; grossAll?: string; classification?: string; exemptions?: string }
export interface CertPayroll {
  id: string; org_id: string; project_id: string; timesheet_id: string | null; number: number; week_ending: string;
  status: 'Draft' | 'Ready' | 'Submitted';
  data: { date?: string; submitted?: string; fringeMethod?: 'cash' | 'plans'; signer?: string; title?: string; contractNo?: string; payDate?: string; rows?: CpRow[] };
}

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const N = (v: unknown) => { const x = parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return isNaN(x) ? 0 : x; };
const sum = (a: number[]) => a.reduce((s, x) => s + N(x), 0);

export function weekEndingOf(dateStr: string) { // Saturday
  const d = new Date(dateStr + 'T00:00:00'); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7)); return d.toISOString().slice(0, 10);
}
export function weekDays(we: string) {
  return [6, 5, 4, 3, 2, 1, 0].map((n) => { const d = new Date(we + 'T00:00:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); });
}
export const blankRow = (empId: string, code: string): TsRow => ({ empId, code, st: [0, 0, 0, 0, 0, 0, 0], ot: [0, 0, 0, 0, 0, 0, 0], perDiem: 0, note: '' });

export function tsCalc(t: Timesheet, emps: Map<string, Employee>, rates: Map<string, Rate>) {
  const out = { rows: [] as (TsRow & { e?: Employee; stH: number; otH: number; hrs: number; rate: number; cost: number })[],
    st: 0, ot: 0, hrs: 0, cost: 0, byCode: {} as Record<string, { hrs: number; cost: number }> };
  for (const r of t.rows ?? []) {
    const e = emps.get(r.empId); const rt = rates.get(r.empId);
    const st = sum(r.st ?? []), ot = sum(r.ot ?? []);
    const rate = N(r.rate) || (rt ? N(rt.rate) + N(rt.fringe) : 0);
    const days = (r.st ?? []).filter((x) => N(x) > 0).length;
    const cost = st * rate + ot * rate * (N(rt?.ot_mult) || 1.5) + N(r.perDiem) * days;
    out.rows.push({ ...r, e, stH: st, otH: ot, hrs: st + ot, rate, cost });
    out.st += st; out.ot += ot; out.hrs += st + ot; out.cost += cost;
    const c = out.byCode[r.code || '—'] ?? (out.byCode[r.code || '—'] = { hrs: 0, cost: 0 }); c.hrs += st + ot; c.cost += cost;
  }
  return out;
}

export function cpCalc(cp: CertPayroll, t: Timesheet | undefined, emps: Map<string, Employee>, rates: Map<string, Rate>) {
  const days = t ? weekDays(t.week_ending) : [];
  const byEmp = new Map<string, { empId: string; e?: Employee; st: number[]; ot: number[]; codes: string[] }>();
  for (const r of t?.rows ?? []) {
    const o = byEmp.get(r.empId) ?? { empId: r.empId, e: emps.get(r.empId), st: [0, 0, 0, 0, 0, 0, 0], ot: [0, 0, 0, 0, 0, 0, 0], codes: [] };
    (r.st ?? []).forEach((v, i) => { o.st[i] += N(v); }); (r.ot ?? []).forEach((v, i) => { o.ot[i] += N(v); });
    if (r.code && !o.codes.includes(r.code)) o.codes.push(r.code);
    byEmp.set(r.empId, o);
  }
  const rows = [...byEmp.values()].map((o) => {
    const d = (cp.data.rows ?? []).find((x) => x.empId === o.empId) ?? ({} as CpRow);
    const rt = rates.get(o.empId);
    const base = N(d.base) || N(rt?.rate), fringe = N(d.fringe) || N(rt?.fringe), otMult = N(rt?.ot_mult) || 1.5;
    const stH = sum(o.st), otH = sum(o.ot);
    const cashFringe = cp.data.fringeMethod === 'plans' ? 0 : fringe;
    const stRate = base + cashFringe, otRate = base * otMult + cashFringe;
    const grossProj = stH * stRate + otH * otRate;
    const grossAll = d.grossAll != null && d.grossAll !== '' ? N(d.grossAll) : grossProj;
    const fica = d.fica != null && d.fica !== '' ? N(d.fica) : +(grossAll * 0.0765).toFixed(2);
    const fed = N(d.fed), other = N(d.other);
    return { ...o, d, base, fringe, otMult, stH, otH, hrs: stH + otH, stRate, otRate, grossProj, grossAll, fica, fed, other,
      net: grossAll - fica - fed - other, classification: d.classification || o.e?.classification || o.e?.craft || '', exemptions: d.exemptions || '' };
  });
  return { days, rows, totalHrs: rows.reduce((s, r) => s + r.hrs, 0), gross: rows.reduce((s, r) => s + r.grossProj, 0) };
}

export async function loadCrew(orgId: string) {
  const [e, r] = await Promise.all([
    supabase.from('employees').select('*').eq('org_id', orgId).order('name'),
    supabase.from('employee_rates').select('employee_id,rate,fringe,ot_mult').eq('org_id', orgId),
  ]);
  const emps = (e.data as Employee[]) ?? [];
  return { emps, empMap: new Map(emps.map((x) => [x.id, x])), rates: new Map(((r.data as Rate[]) ?? []).map((x) => [x.employee_id, x])) };
}
