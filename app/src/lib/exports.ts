// Import files for payroll and accounting systems that Draco doesn't connect to
// directly (or not yet): ADP Workforce Now (pay data batch, "EPI" file), RUN
// Powered by ADP, Paychex Flex, QuickBooks Desktop / Enterprise (IIF), and a
// daily timecard file for Sage 300 CRE, Viewpoint Vista and Foundation.
// Hours come only from APPROVED timesheets.
import { supabase } from './supabase';
import { weekDays, type Employee, type Timesheet } from './payroll';
import type { PayApp, Project, SovLine } from './pm';

const N = (v: unknown) => { const x = parseFloat(String(v ?? '')); return isNaN(x) ? 0 : x; };
const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const r2 = (n: number) => Math.round(n * 100) / 100;

export function download(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface WeekData { weekEnding: string; sheets: (Timesheet & { project: Pick<Project, 'id' | 'number' | 'name'> })[]; emps: Map<string, Employee>; unapproved: number }

export async function loadWeek(orgId: string, weekEnding: string): Promise<WeekData> {
  const [{ data: ts }, { data: ps }, { data: es }] = await Promise.all([
    supabase.from('timesheets').select('*').eq('org_id', orgId).eq('week_ending', weekEnding),
    supabase.from('projects').select('id,number,name').eq('org_id', orgId),
    supabase.from('employees').select('*').eq('org_id', orgId)]);
  const pmap = new Map(((ps ?? []) as Pick<Project, 'id' | 'number' | 'name'>[]).map((p) => [p.id, p]));
  const all = (ts ?? []) as Timesheet[];
  return { weekEnding, emps: new Map(((es ?? []) as Employee[]).map((e) => [e.id, e])), unapproved: all.filter((t) => t.status !== 'Approved').length,
    sheets: all.filter((t) => t.status === 'Approved').map((t) => ({ ...t, project: pmap.get(t.project_id) ?? { id: t.project_id, number: null, name: '' } })) };
}

// Employee × project totals for the week (per diem summed per day worked).
function totals(w: WeekData) {
  const m = new Map<string, { e?: Employee; empId: string; project: string; st: number; ot: number; perDiem: number }>();
  for (const t of w.sheets) for (const r of t.rows ?? []) {
    const key = `${r.empId}|${t.project.number ?? t.project.id}`;
    const o = m.get(key) ?? { e: w.emps.get(r.empId), empId: r.empId, project: t.project.number ?? '', st: 0, ot: 0, perDiem: 0 };
    o.st += (r.st ?? []).reduce((s, x) => s + N(x), 0); o.ot += (r.ot ?? []).reduce((s, x) => s + N(x), 0);
    o.perDiem += N(r.perDiem) * (r.st ?? []).filter((x) => N(x) > 0).length;
    m.set(key, o);
  }
  return [...m.values()];
}
const fileNo = (e: Employee | undefined, id: string) => e?.employee_no || `MISSING-${id.slice(0, 6)}`;

export interface AdpSettings { coCode: string; batchId: string; perDiemCode: string; deptByProject: boolean }

/** ADP Workforce Now pay data batch import (EPI file). */
export function adpWfn(w: WeekData, s: AdpSettings) {
  const head = ['Co Code', 'Batch ID', 'File #', 'Temp Dept', 'Reg Hours', 'O/T Hours', 'Earnings 3 Code', 'Earnings 3 Amount'];
  const rows = totals(w).map((t) => [s.coCode, s.batchId, fileNo(t.e, t.empId), s.deptByProject ? t.project : '', r2(t.st), r2(t.ot),
    t.perDiem ? s.perDiemCode : '', t.perDiem ? r2(t.perDiem) : '']);
  return { name: `EPI${s.coCode}${s.batchId}.csv`, text: toCsv([head, ...rows]), count: rows.length };
}
/** RUN Powered by ADP — hours import. */
export function adpRun(w: WeekData) {
  const rows = merge(totals(w)).map((t) => [fileNo(t.e, t.empId), t.e?.name ?? '', r2(t.st), r2(t.ot), t.perDiem ? r2(t.perDiem) : '']);
  return { name: `RUN_hours_${w.weekEnding}.csv`, text: toCsv([['Employee ID', 'Employee Name', 'Regular Hours', 'Overtime Hours', 'Per Diem'], ...rows]), count: rows.length };
}
/** Paychex Flex — hours import. */
export function paychex(w: WeekData) {
  const rows = merge(totals(w)).map((t) => [fileNo(t.e, t.empId), t.e?.name ?? '', 'Hourly', r2(t.st), 'Overtime', r2(t.ot)]);
  return { name: `Paychex_hours_${w.weekEnding}.csv`, text: toCsv([['Worker ID', 'Worker Name', 'Earning 1', 'Hours 1', 'Earning 2', 'Hours 2'], ...rows]), count: rows.length };
}
function merge(t: ReturnType<typeof totals>) {
  const m = new Map<string, (typeof t)[number]>();
  for (const x of t) { const o = m.get(x.empId); if (!o) m.set(x.empId, { ...x }); else { o.st += x.st; o.ot += x.ot; o.perDiem += x.perDiem; } }
  return [...m.values()];
}
/** Daily timecards by job and cost code — Sage 300 CRE, Viewpoint Vista, Foundation, or any system that maps a CSV. */
export function timecards(w: WeekData, system: string) {
  const days = weekDays(w.weekEnding);
  const rows: unknown[][] = [];
  for (const t of w.sheets) for (const r of t.rows ?? []) {
    const e = w.emps.get(r.empId);
    days.forEach((d, i) => {
      const st = N(r.st?.[i]), ot = N(r.ot?.[i]);
      if (!st && !ot) return;
      const [code, ...rest] = String(r.code ?? '').split(' ');
      rows.push([fileNo(e, r.empId), e?.name ?? '', d, t.project.number ?? '', t.project.name, code, rest.join(' '), e?.classification ?? e?.craft ?? '',
        r2(st), r2(ot), st ? N(r.perDiem) || '' : '']);
    });
  }
  const head = ['Employee No', 'Employee Name', 'Date', 'Job', 'Job Name', 'Cost Code', 'Cost Code Description', 'Class', 'Regular Hours', 'Overtime Hours', 'Per Diem'];
  return { name: `${system.replace(/\W+/g, '_')}_timecards_${w.weekEnding}.csv`, text: toCsv([head, ...rows]), count: rows.length };
}

/** QuickBooks Desktop / Enterprise IIF invoice for a pay application (this period, less retainage). */
export function iifInvoice(p: Pick<Project, 'number' | 'name' | 'client'>, a: PayApp, sov: SovLine[], acct: { ar: string; income: string; retainage: string; item: string }) {
  const d = (s: string | null) => { const x = s ? new Date(s + 'T00:00:00') : new Date(); return `${x.getMonth() + 1}/${x.getDate()}/${x.getFullYear()}`; };
  const date = d(a.period_to);
  const name = `${(p.client || 'Customer').replace(/[:\t]/g, ' ')}:${`${p.number ?? ''} ${p.name}`.trim().replace(/[:\t]/g, ' ')}`;
  const doc = `${p.number ?? 'PA'}-${a.number}`;
  const ret = Number(a.retainage_pct) || 0;
  const lines: [string, number][] = []; let retain = 0;
  for (const l of sov) {
    const pl = a.lines.find((x) => x.sov_id === l.id); if (!pl) continue;
    const amt = r2(N(pl.this_period) + N(pl.stored) - N(pl.stored_prev)); if (!amt) continue;
    lines.push([`${l.item} ${l.description}`, amt]); if (l.retainage) retain += amt * ret;
  }
  retain = r2(retain);
  const gross = r2(lines.reduce((s, x) => s + x[1], 0));
  const T = (...c: (string | number)[]) => c.join('\t');
  const out = [
    T('!TRNS', 'TRNSID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'AMOUNT', 'DOCNUM', 'MEMO'),
    T('!SPL', 'SPLID', 'TRNSTYPE', 'DATE', 'ACCNT', 'NAME', 'AMOUNT', 'DOCNUM', 'MEMO', 'QNTY', 'PRICE', 'INVITEM'),
    T('!ENDTRNS'),
    T('TRNS', '', 'INVOICE', date, acct.ar, name, r2(gross - retain), doc, `Pay application #${a.number}`),
    ...lines.map(([desc, amt]) => T('SPL', '', 'INVOICE', date, acct.income, '', -amt, doc, desc.replace(/\t/g, ' '), -1, amt, acct.item)),
    ...(retain ? [T('SPL', '', 'INVOICE', date, acct.retainage, '', retain, doc, `Retainage withheld (${Math.round(ret * 1000) / 10}%)`, '', '', '')] : []),
    T('ENDTRNS'),
  ];
  return { name: `${doc}_invoice.iif`, text: out.join('\r\n') + '\r\n', gross, retain, net: r2(gross - retain) };
}
