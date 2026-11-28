// Project management logs, carried over from the Black Bull management system.
// Each log's form fields are Black Bull's; the ones Draco queries on (number,
// rev, title, status, dates, amount, days, ball in court) are stored in their
// own columns of pm_records, the rest in the record's `data`.
import { supabase } from './supabase';

export type PmKind = 'submittal' | 'rfi' | 'change' | 'transmittal' | 'daily' | 'deficiency' | 'closeout';

export type FieldType = 'text' | 'textarea' | 'select' | 'date' | 'money' | 'number';
export interface Field {
  k: string; label: string; type?: FieldType; w?: number; ph?: string; req?: boolean; rows?: number;
  options?: (string | [string, string])[];
  col?: 'number' | 'rev' | 'title' | 'status' | 'record_date' | 'due_on' | 'amount' | 'days' | 'ball_in_court';
}

export interface Project {
  id: string; org_id: string; name: string; number: string | null; client: string | null;
  location: string | null; phase: string; status: string; project_type: string | null;
  contract_amount: number | null; retainage_pct: number | null; duration_days: number | null;
  ntp_on: string | null; substantial_on: string | null; details: Record<string, string>;
}

export interface PmRecord {
  id: string; org_id: string; project_id: string; kind: PmKind; number: string; rev: string;
  title: string | null; status: string; record_date: string | null; due_on: string | null;
  amount: number | null; days: number | null; ball_in_court: string | null;
  parent_id: string | null; data: Record<string, string>; created_at: string; updated_at: string;
}

export const PHASES = ['Lead', 'Bidding', 'Awarded', 'Active', 'Closeout', 'Complete', 'Lost', 'No Bid'];
export const PTYPES = ['Federal', 'Commercial', 'Residential', 'Oil & Gas', 'Municipal', 'Industrial', 'Utility'];

const SD_TYPES = ['SD-01 Preconstruction Submittals', 'SD-02 Shop Drawings', 'SD-03 Product Data', 'SD-04 Samples',
  'SD-05 Design Data', 'SD-06 Test Reports', 'SD-07 Certificates', "SD-08 Manufacturer's Instructions",
  "SD-09 Manufacturer's Field Reports", 'SD-10 Operation and Maintenance Data', 'SD-11 Closeout Submittals',
  'Shop Drawings', 'Product Data', 'Samples', 'Mix Design', 'Mock-up', 'Schedule', 'Safety Plan',
  'Quality Control Plan', 'WPS / PQR', 'Welder Qualifications', 'Other'];
const ACTION_CODES: [string, string][] = [['', ''], ['A', 'A — Approved as submitted'],
  ['B', 'B — Approved, except as noted'], ['C', 'C — Approved, except as noted; resubmit'],
  ['D', 'D — Will be returned by separate correspondence'], ['E', 'E — Disapproved'],
  ['F', 'F — Receipt acknowledged'], ['FX', 'FX — Receipt acknowledged, does not comply'],
  ['AN', 'Approved as Noted'], ['R&R', 'Revise & Resubmit'], ['NET', 'No Exceptions Taken']];

export interface LogDef {
  kind: PmKind; label: string; one: string; statuses: string[]; open: string[];
  fields: Field[]; columns: { k: string; label: string; money?: boolean; date?: boolean }[];
  defaults: () => Record<string, string>;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10);
};

export const LOGS: LogDef[] = [
  { kind: 'submittal', label: 'Submittals', one: 'Submittal',
    statuses: ['Not Submitted', 'Submitted', 'In Review', 'Approved', 'Approved as Noted', 'Resubmit', 'Rejected', 'Closed'],
    open: ['Not Submitted', 'Submitted', 'In Review', 'Resubmit'],
    fields: [
      { k: 'number', label: 'Submittal no.', w: 2, col: 'number' }, { k: 'rev', label: 'Rev', w: 1, col: 'rev' },
      { k: 'spec', label: 'Spec section', w: 3, ph: '03 30 00' }, { k: 'para', label: 'Paragraph', w: 2, ph: '1.5.2' },
      { k: 'type', label: 'Type', type: 'select', options: SD_TYPES, w: 4 },
      { k: 'title', label: 'Title / description', req: true, w: 8, col: 'title' },
      { k: 'approval', label: 'Review', type: 'select', options: ['Owner Approval', 'For Information Only', 'Engineer Review', 'Internal'], w: 4 },
      { k: 'sub', label: 'Subcontractor / supplier', w: 4 },
      { k: 'required', label: 'Required / submit-by', type: 'date', w: 2, col: 'due_on' },
      { k: 'needBy', label: 'Need on site', type: 'date', w: 2 }, { k: 'submitted', label: 'Submitted', type: 'date', w: 2, col: 'record_date' },
      { k: 'returned', label: 'Returned', type: 'date', w: 2 },
      { k: 'status', label: 'Status', type: 'select', w: 4, col: 'status',
        options: ['Not Submitted', 'Submitted', 'In Review', 'Approved', 'Approved as Noted', 'Resubmit', 'Rejected', 'Closed'] },
      { k: 'action', label: 'Action code on return', type: 'select', options: ACTION_CODES, w: 4 },
      { k: 'ballInCourt', label: 'Ball in court', w: 4, ph: 'Owner / us / sub', col: 'ball_in_court' },
      { k: 'notes', label: 'Notes / reviewer comments', type: 'textarea', w: 12 }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'rev', label: 'Rev' }, { k: 'spec', label: 'Spec' }, { k: 'title', label: 'Title' },
      { k: 'required', label: 'Submit by', date: true }, { k: 'status', label: 'Status' }, { k: 'ballInCourt', label: 'Ball in court' }],
    defaults: () => ({ rev: '0', type: 'SD-03 Product Data', approval: 'Owner Approval', status: 'Not Submitted' }) },

  { kind: 'rfi', label: 'RFIs', one: 'RFI', statuses: ['Open', 'Answered', 'Closed', 'Void'], open: ['Open'],
    fields: [
      { k: 'number', label: 'RFI no.', w: 2, col: 'number' }, { k: 'subject', label: 'Subject', req: true, w: 10, col: 'title' },
      { k: 'spec', label: 'Spec section', w: 3 }, { k: 'drawing', label: 'Drawing / detail', w: 3 },
      { k: 'to', label: 'To', w: 3, ph: 'Owner / A-E' }, { k: 'from', label: 'From', w: 3 },
      { k: 'dateSent', label: 'Date sent', type: 'date', w: 3, col: 'record_date' },
      { k: 'due', label: 'Response needed by', type: 'date', w: 3, col: 'due_on' },
      { k: 'ballInCourt', label: 'Ball in court', w: 3, col: 'ball_in_court' },
      { k: 'status', label: 'Status', type: 'select', options: ['Open', 'Answered', 'Closed', 'Void'], w: 3, col: 'status' },
      { k: 'question', label: 'Question', type: 'textarea', w: 12, rows: 4 },
      { k: 'proposed', label: "Contractor's proposed solution", type: 'textarea', w: 12, rows: 3 },
      { k: 'costImpact', label: 'Cost impact', type: 'select', options: ['Unknown', 'None', 'Yes'], w: 3 },
      { k: 'schedImpact', label: 'Schedule impact', type: 'select', options: ['Unknown', 'None', 'Yes'], w: 3 },
      { k: 'pco', label: 'Related PCO / CO', w: 6 },
      { k: 'response', label: 'Response', type: 'textarea', w: 12, rows: 4 },
      { k: 'dateResp', label: 'Date answered', type: 'date', w: 3 }, { k: 'respBy', label: 'Answered by', w: 5 }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'subject', label: 'Subject' }, { k: 'dateSent', label: 'Sent', date: true },
      { k: 'due', label: 'Due', date: true }, { k: 'ballInCourt', label: 'Ball in court' }, { k: 'status', label: 'Status' }],
    defaults: () => ({ dateSent: today(), due: addDays(today(), 10), status: 'Open', ballInCourt: 'Owner', costImpact: 'Unknown', schedImpact: 'Unknown' }) },

  { kind: 'change', label: 'Change Orders', one: 'Change',
    statuses: ['Pending', 'Submitted', 'Approved', 'Rejected', 'Executed', 'Void'], open: ['Pending', 'Submitted'],
    fields: [
      { k: 'number', label: 'No.', w: 2, col: 'number' },
      { k: 'type', label: 'Type', type: 'select', w: 4, options: [['PCO', 'PCO — Potential change / pricing request'], ['CO', 'CO — Owner change order'],
        ['Mod', 'Mod — Contract modification (federal)'], ['Sub CO', 'Sub CO — Subcontractor change order'], ['Field', 'Field directive / T&M']] },
      { k: 'status', label: 'Status', type: 'select', options: ['Pending', 'Submitted', 'Approved', 'Rejected', 'Executed', 'Void'], w: 3, col: 'status' },
      { k: 'reason', label: 'Reason', type: 'select', w: 3, options: ['Owner request', 'Design error / omission', 'Differing site condition', 'Regulatory', 'Value engineering', 'Schedule', 'Other'] },
      { k: 'title', label: 'Title', req: true, w: 12, col: 'title' },
      { k: 'description', label: 'Description of change', type: 'textarea', w: 12, rows: 4 },
      { k: 'cost', label: 'Amount (+ add / − deduct)', type: 'money', w: 3, col: 'amount' },
      { k: 'days', label: 'Time (days)', type: 'number', w: 2, col: 'days' },
      { k: 'sub', label: 'Subcontractor', w: 4 }, { k: 'rfi', label: 'Related RFI', w: 3 },
      { k: 'dateInit', label: 'Initiated', type: 'date', w: 3, col: 'record_date' },
      { k: 'dateSubmitted', label: 'Submitted', type: 'date', w: 3 }, { k: 'dateExec', label: 'Executed / approved', type: 'date', w: 3 },
      { k: 'ownerRef', label: 'Owner CO / Mod no.', w: 3 },
      { k: 'breakdown', label: 'Cost breakdown (labor, material, equipment, sub, markup)', type: 'textarea', w: 12, rows: 4 }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'type', label: 'Type' }, { k: 'title', label: 'Title' },
      { k: 'cost', label: 'Amount', money: true }, { k: 'days', label: 'Days' }, { k: 'status', label: 'Status' }],
    defaults: () => ({ type: 'PCO', status: 'Pending', dateInit: today(), reason: 'Owner request' }) },

  { kind: 'transmittal', label: 'Transmittals', one: 'Transmittal', statuses: ['Issued', 'Acknowledged'], open: [],
    fields: [
      { k: 'number', label: 'No.', w: 2, col: 'number' }, { k: 'date', label: 'Date', type: 'date', w: 3, col: 'record_date' },
      { k: 'via', label: 'Via', type: 'select', options: ['Email', 'Hand delivered', 'Courier', 'Owner portal', 'Mail'], w: 3 },
      { k: 'purpose', label: 'Purpose', type: 'select', w: 4, col: 'title',
        options: ['For approval', 'For information', 'For review and comment', 'As requested', 'For your records', 'Resubmittal'] },
      { k: 'to', label: 'To', w: 6 }, { k: 'from', label: 'From', w: 6 },
      { k: 'items', label: 'Items transmitted (one per line: copies · description)', type: 'textarea', w: 12, rows: 6,
        ph: '1 · Submittal 012 Rev 1 — Rebar shop drawings\n2 · Concrete mix design 4000 psi' },
      { k: 'remarks', label: 'Remarks', type: 'textarea', w: 12, rows: 2 },
      { k: 'status', label: 'Status', type: 'select', options: ['Issued', 'Acknowledged'], w: 3, col: 'status' }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'date', label: 'Date', date: true }, { k: 'to', label: 'To' },
      { k: 'purpose', label: 'Purpose' }, { k: 'via', label: 'Via' }],
    defaults: () => ({ date: today(), via: 'Email', purpose: 'For approval', status: 'Issued' }) },

  { kind: 'daily', label: 'Daily Reports', one: 'Daily report', statuses: ['Draft', 'Submitted'], open: ['Draft'],
    fields: [
      { k: 'date', label: 'Date', type: 'date', req: true, w: 3, col: 'record_date' }, { k: 'number', label: 'Report no.', w: 2, col: 'number' },
      { k: 'by', label: 'Prepared by', w: 4, col: 'title' }, { k: 'shift', label: 'Hours worked', w: 3, ph: '07:00–16:30' },
      { k: 'weather', label: 'Weather (AM / PM)', w: 4, ph: 'Clear 58° / Partly cloudy 84°' }, { k: 'precip', label: 'Precip / wind', w: 4 },
      { k: 'siteCond', label: 'Site conditions', w: 4, ph: 'Dry, muddy, lost time?' },
      { k: 'workforce', label: 'Workforce — one per line: employer · trade · headcount · hours', type: 'textarea', w: 6, rows: 5, ph: 'Our crew · Pipefitters · 4 · 40' },
      { k: 'equipment', label: 'Equipment — one per line: item · hours used · idle', type: 'textarea', w: 6, rows: 5, ph: 'CAT 320 excavator · 8 · 0' },
      { k: 'work', label: 'Work performed by feature of work / location', type: 'textarea', w: 12, rows: 4 },
      { k: 'qcPrep', label: 'Preparatory phase', type: 'textarea', w: 4, rows: 3 },
      { k: 'qcInitial', label: 'Initial phase', type: 'textarea', w: 4, rows: 3 },
      { k: 'qcFollow', label: 'Follow-up inspections', type: 'textarea', w: 4, rows: 3 },
      { k: 'tests', label: 'Tests performed / results', type: 'textarea', w: 6, rows: 3 },
      { k: 'materials', label: 'Materials received / rejected', type: 'textarea', w: 6, rows: 3 },
      { k: 'safety', label: 'Safety — toolbox talk, inspections, incidents, near misses', type: 'textarea', w: 6, rows: 3 },
      { k: 'delays', label: 'Delays, conflicts, instructions received, visitors', type: 'textarea', w: 6, rows: 3 },
      { k: 'deficienciesNoted', label: 'Deficiencies noted / corrected today', type: 'textarea', w: 12, rows: 2 },
      { k: 'status', label: 'Status', type: 'select', options: ['Draft', 'Submitted'], w: 3, col: 'status' }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'date', label: 'Date', date: true }, { k: 'by', label: 'Prepared by' },
      { k: 'weather', label: 'Weather' }, { k: 'status', label: 'Status' }],
    defaults: () => ({ date: today(), shift: '07:00–16:30', status: 'Draft' }) },

  { kind: 'deficiency', label: 'Deficiencies & Punch', one: 'Deficiency', statuses: ['Open', 'Corrected', 'Verified'], open: ['Open', 'Corrected'],
    fields: [
      { k: 'number', label: 'No.', w: 2, col: 'number' },
      { k: 'phase', label: 'Phase', type: 'select', options: ['Construction', 'Pre-final punch', 'Final punch', 'Warranty'], w: 4 },
      { k: 'found', label: 'Found during', type: 'select', w: 3,
        options: ['QC inspection', 'Owner QA', 'Preparatory meeting', 'Initial phase', 'Follow-up', 'Failed test', 'Punch walk', 'Third-party inspection'] },
      { k: 'status', label: 'Status', type: 'select', options: ['Open', 'Corrected', 'Verified'], w: 3, col: 'status' },
      { k: 'desc', label: 'Deficiency', req: true, w: 12, col: 'title' },
      { k: 'location', label: 'Location / feature of work', w: 4 }, { k: 'spec', label: 'Spec / drawing reference', w: 4 },
      { k: 'responsible', label: 'Responsible party', w: 4, col: 'ball_in_court' },
      { k: 'dateFound', label: 'Date found', type: 'date', w: 3, col: 'record_date' },
      { k: 'correctBy', label: 'Correct by', type: 'date', w: 3, col: 'due_on' },
      { k: 'dateCorrected', label: 'Corrected', type: 'date', w: 3 }, { k: 'dateVerified', label: 'Verified', type: 'date', w: 3 },
      { k: 'verifiedBy', label: 'Verified by', w: 6 },
      { k: 'notes', label: 'Corrective action / notes', type: 'textarea', w: 12, rows: 3 }],
    columns: [{ k: 'number', label: 'No.' }, { k: 'desc', label: 'Deficiency' }, { k: 'location', label: 'Location' },
      { k: 'responsible', label: 'Responsible' }, { k: 'correctBy', label: 'Correct by', date: true }, { k: 'status', label: 'Status' }],
    defaults: () => ({ phase: 'Construction', found: 'QC inspection', status: 'Open', dateFound: today(), correctBy: addDays(today(), 7) }) },

  { kind: 'closeout', label: 'Closeout', one: 'Closeout item', statuses: ['Not Started', 'In Progress', 'Submitted', 'Complete', 'N/A'],
    open: ['Not Started', 'In Progress', 'Submitted'],
    fields: [
      { k: 'item', label: 'Item', req: true, w: 12, col: 'title' },
      { k: 'status', label: 'Status', type: 'select', options: ['Not Started', 'In Progress', 'Submitted', 'Complete', 'N/A'], w: 3, col: 'status' },
      { k: 'responsible', label: 'Responsible', w: 5, col: 'ball_in_court' },
      { k: 'due', label: 'Due', type: 'date', w: 2, col: 'due_on' }, { k: 'done', label: 'Completed', type: 'date', w: 2, col: 'record_date' },
      { k: 'notes', label: 'Notes', type: 'textarea', w: 12, rows: 2 }],
    columns: [{ k: 'item', label: 'Item' }, { k: 'responsible', label: 'Responsible' }, { k: 'due', label: 'Due', date: true },
      { k: 'done', label: 'Completed', date: true }, { k: 'status', label: 'Status' }],
    defaults: () => ({ status: 'Not Started' }) },
];

export const CLOSEOUT_TEMPLATE = ['Substantial completion inspection / punch list issued', 'Punch list complete and verified',
  'Final inspection', 'Certificate of occupancy / beneficial occupancy', 'As-built / record drawings', 'O&M manuals',
  'Warranties and guarantees (one-year from substantial completion)', 'Owner training completed',
  'Spare parts, attic stock and keys turned over', 'Testing, balancing and commissioning reports', 'Final cleaning',
  'Demobilization — temporary facilities removed', 'Consent of surety to final payment',
  'Release of liens / final lien waivers (GC and subs)', 'Certified payroll / compliance closeout',
  'Final change order reconciliation', 'Final pay application and retainage release',
  'Contractor performance evaluation (CPARS / owner reference)', 'Project file archived'];

export const logDef = (kind: string) => LOGS.find((l) => l.kind === kind);

// Flatten a stored record into form values (columns win over data).
export function toForm(def: LogDef, r: PmRecord | null): Record<string, string> {
  if (!r) return def.defaults();
  const v: Record<string, string> = { ...(r.data ?? {}) };
  for (const f of def.fields) {
    if (!f.col) continue;
    const c = (r as unknown as Record<string, unknown>)[f.col];
    v[f.k] = c == null ? '' : String(c);
  }
  return v;
}

// Split form values into columns and data for pm_records.
export function fromForm(def: LogDef, v: Record<string, string>) {
  const row: Record<string, unknown> = { number: '', rev: '0', status: def.statuses[0], title: null,
    record_date: null, due_on: null, amount: null, days: null, ball_in_court: null };
  const data: Record<string, string> = {};
  for (const f of def.fields) {
    const val = (v[f.k] ?? '').trim();
    if (!f.col) { if (val) data[f.k] = val; continue; }
    if (f.col === 'amount') row.amount = val === '' ? null : Number(val.replace(/[$,\s]/g, ''));
    else if (f.col === 'days') row.days = val === '' ? null : parseInt(val, 10);
    else if (f.col === 'number' || f.col === 'rev') row[f.col] = val || (f.col === 'rev' ? '0' : '');
    else if (f.col === 'status') row.status = val || def.statuses[0];
    else row[f.col] = val || null;
  }
  return { ...row, data } as Record<string, unknown>;
}

export function nextNumber(rows: PmRecord[]) {
  const n = rows.reduce((m, r) => Math.max(m, parseInt((r.number.match(/(\d+)\s*$/) ?? ['', '0'])[1], 10) || 0), 0);
  return String(n + 1).padStart(3, '0');
}

export const isLate = (def: LogDef, r: PmRecord) =>
  def.open.includes(r.status) && !!r.due_on && r.due_on < today();

export const money = (n: number | null | undefined, d = 0) =>
  n == null || isNaN(n) ? '—' : (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fdate = (s: string | null | undefined) => {
  if (!s) return '—';
  const d = new Date(s.slice(0, 10) + 'T00:00:00');
  return isNaN(+d) ? s : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

// Contract math (Black Bull projects.js): executed COs / Mods add to the contract.
export function contractValue(p: Project, changes: PmRecord[]) {
  return (Number(p.contract_amount) || 0) + changes
    .filter((c) => c.status === 'Executed' && ['CO', 'Mod'].includes(c.data?.type ?? ''))
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);
}
export function contractDays(p: Project, changes: PmRecord[]) {
  return (p.duration_days || 0) + changes
    .filter((c) => c.status === 'Executed' && ['CO', 'Mod'].includes(c.data?.type ?? ''))
    .reduce((s, c) => s + (c.days || 0), 0);
}

// ----- schedule of values and pay applications (G702 / G703 math)
export interface SovLine { id: string; project_id: string; item: string; description: string; scheduled: number; retainage: boolean; sort: number }
export interface PayLine { sov_id: string; prev_billed: number; this_period: number; stored: number; stored_prev: number }
export interface PayApp {
  id: string; project_id: string; number: number; period_from: string | null; period_to: string | null;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Paid'; retainage_pct: number; prev_payments: number; lines: PayLine[];
}

export function payAppCalc(a: PayApp, sov: SovLine[]) {
  const ret = Number(a.retainage_pct) || 0;
  const lines = sov.map((s) => {
    const l = a.lines.find((x) => x.sov_id === s.id) ?? { sov_id: s.id, prev_billed: 0, this_period: 0, stored: 0, stored_prev: 0 };
    const prev = Number(l.prev_billed) || 0, tp = Number(l.this_period) || 0, st = Number(l.stored) || 0;
    const total = prev + tp + st;
    const sched = Number(s.scheduled) || 0;
    return { sov: s, line: l, prev, tp, st, total, pc: sched ? total / sched : 0, balance: sched - total,
      ret: s.retainage ? total * ret : 0, over: total > sched + 0.5 };
  });
  const sum = (f: (x: typeof lines[number]) => number) => lines.reduce((t, x) => t + f(x), 0);
  const scheduled = sum((x) => Number(x.sov.scheduled) || 0), total = sum((x) => x.total), retainage = sum((x) => x.ret);
  const earnedLessRet = total - retainage, prevPay = Number(a.prev_payments) || 0;
  return { lines, scheduled, prev: sum((x) => x.prev), tp: sum((x) => x.tp), st: sum((x) => x.st), total, retainage,
    earnedLessRet, prevPay, due: earnedLessRet - prevPay, pcComplete: scheduled ? total / scheduled : 0,
    balanceToFinish: scheduled - total };
}

export async function loadProject(id: string) {
  const { data } = await supabase.from('projects')
    .select('id,org_id,name,number,client,location,phase,status,project_type,contract_amount,retainage_pct,duration_days,ntp_on,substantial_on,details')
    .eq('id', id).maybeSingle();
  return data as Project | null;
}
