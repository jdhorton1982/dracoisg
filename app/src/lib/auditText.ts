// Turns an audit row into something a person can read. The raw row still goes to the CSV export.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ACTION: Record<string, string> = {
  'org.created': 'Company created',
  'org.updated': 'Company details changed',
  'org.logo': 'Company logo changed',
  'org.doc_colors': 'Document colors changed',
  'org.module_picks_set': 'Modules changed',
  'org.industries_set': 'Industries changed',
  'org.modules_on': 'Modules switched on',
  'org.modules_off': 'Modules switched off',
  'org.plan_set': 'Plan changed',
  'member.invited': 'Member invited',
  'member.invite_revoked': 'Invitation cancelled',
  'member.joined': 'Member joined',
  'member.role_changed': 'Member role changed',
  'member.left': 'Member left',
  'member.removed': 'Member removed',
  'project.created': 'Project created',
  'project.updated': 'Project changed',
  'project.area_added': 'Project area added',
  'project.system_added': 'Project system added',
  'document.added': 'Document added',
  'document.revised': 'Document revised',
  'document.status': 'Document status changed',
  'form.signed': 'Form signed',
  'form.locked': 'Form completed',
  'form.voided': 'Form voided',
  'lab_link.created': 'Lab upload link created',
  'lab_link.revoked': 'Lab upload link turned off',
  'lab_result.filed': 'Lab result filed',
  'lab_result.accepted': 'Lab result accepted',
  'lab_result.rejected': 'Lab result rejected',
  'creator.created': 'Form template created',
  'creator.published': 'Form template published',
  'integration.connect_started': 'Connection started',
  'integration.disconnected': 'Connection removed',
  'audit.run': 'Project audit run',
  'chat.text_started': 'Text message conversation started',
  'chat.exported': 'Project chat downloaded',
  'audit.finding_accepted': 'Audit finding accepted as is',
  'audit.finding_open': 'Audit finding reopened',
  'audit.finding_cleared': 'Audit finding cleared',
  'integration.connected': 'Connection made',
  'integration.settings_changed': 'Connection settings changed',
  'integration.export': 'Sent to connected app',
  'mcp.call': 'Assistant tool used',
  'estimate.document_read': 'Bid document read',
  'estimate.takeoff_submitted': 'Takeoff sent by assistant',
  'form.sign_requested': 'Signature requested by email', 'form.signed_by_link': 'Form signed through an emailed link', 'form.emailed': 'Form emailed',
  'quality.manual_issued': 'Quality manual issued', 'quality.plan_issued': 'Project quality plan issued', 'quality.itp_approved': 'Inspection and test plan approved',
  'project.schedule_proposed': 'Schedule activities sent by assistant', 'project.schedule_accepted': 'Assistant\'s schedule activities added', 'project.schedule_dismissed': 'Assistant\'s schedule list dismissed',
  'project.submittals_proposed': 'Submittal register sent by assistant', 'project.submittals_accepted': 'Assistant\'s submittals created', 'project.submittals_dismissed': 'Assistant\'s submittal register dismissed',
};

// Record tables written by the shared trigger arrive as "<table>.insert|update|delete".
const TABLE: Record<string, string> = {
  pm_records: 'Project record', pm_record_files: 'Record attachment', proposals: 'Proposal',
  qc_records: 'QC record', form_records: 'Form', sov_lines: 'Schedule of values line',
  pay_apps: 'Pay application', companies: 'Company', employees: 'Employee', employee_rates: 'Pay rate',
  timesheets: 'Timesheet', cert_payrolls: 'Certified payroll', estimates: 'Estimate',
  bid_packages: 'Bid package', job_budget_lines: 'Budget line', job_costs: 'Job cost',
  subcontracts: 'Subcontract', sub_invoices: 'Subcontractor invoice', purchase_orders: 'Purchase order',
  material_receipts: 'Material receipt', schedule_activities: 'Schedule activity',
  equipment: 'Equipment', equipment_logs: 'Equipment log', training_records: 'Training record',
  contacts: 'Contact', opportunities: 'Opportunity', project_members: 'Project member',
  daily_reviews: 'Daily review', turnover_books: 'Turnover book',
};
const VERB: Record<string, string> = { insert: 'added', update: 'changed', delete: 'deleted' };

/** "weld_audit" → "Weld audit". */
export function humanize(s: string) {
  const t = s.replace(/[_.]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : s;
}

export function actionLabel(action: string) {
  if (ACTION[action]) return ACTION[action];
  const [table, op] = action.split('.');
  if (op && VERB[op]) return `${TABLE[table] ?? humanize(table.replace(/s$/, ''))} ${VERB[op]}`;
  return humanize(action);
}

export interface DetailLine { label: string; text: string }
export type Names = Record<string, string>;

const isList = (v: unknown): v is unknown[] => Array.isArray(v);
const isPair = (v: unknown): v is [unknown[], unknown[]] => isList(v) && v.length === 2 && isList(v[0]) && isList(v[1]);

function one(v: unknown, names: Names): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string') return names[v] ?? (UUID.test(v) ? '' : v);
  if (typeof v === 'number') return String(v);
  if (isList(v)) return v.map((x) => one(x, names)).filter(Boolean).join(', ') || 'None';
  return Object.entries(v as Record<string, unknown>)
    .map(([k, x]) => { const t = one(x, names); return t ? `${humanize(k).toLowerCase()} ${t}` : ''; })
    .filter(Boolean).join(', ');
}

const list = (keys: unknown[], names: Names) => keys
  .map((k) => (typeof k === 'string' && !names[k] && /^[a-z0-9_]+$/.test(k) ? humanize(k) : one(k, names)))
  .filter(Boolean).join(', ');

/**
 * Readable lines for a row's details. A [before, after] pair of lists becomes what was added and what
 * was removed, so a long unchanged list is never printed twice. Bare record ids are left out: they are
 * in the export, and mean nothing on screen.
 */
export function detailLines(details: Record<string, unknown> | null | undefined, names: Names = {}): DetailLine[] {
  const out: DetailLine[] = [];
  for (const [k, v] of Object.entries(details ?? {})) {
    const label = humanize(k);
    if (isPair(v)) {
      const [before, after] = v;
      const added = after.filter((x) => !before.includes(x));
      const removed = before.filter((x) => !after.includes(x));
      if (added.length) out.push({ label: `${label} added`, text: list(added, names) });
      if (removed.length) out.push({ label: `${label} removed`, text: list(removed, names) });
      if (!added.length && !removed.length) out.push({ label, text: `No change (${after.length} selected)` });
      continue;
    }
    const text = one(v, names);
    if (text) out.push({ label, text });
  }
  return out;
}
