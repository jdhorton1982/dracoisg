// QC modules on Draco's data. Each module's record tabs come from its source
// app's MODULE_CONFIG (scripts/sync-qc-config.mjs → src/qc/<module>.json), so
// the tabs, columns, groups and job book order match the app exactly. Records
// live in qc_records keyed by module + tab, fields in `data`.
import { supabase } from './supabase';
import SHEET_GROUPS from '../qc/_groups.json';

export interface QcCol {
  key: string; label: string; type?: 'text' | 'textarea' | 'date' | 'number' | 'select' | 'multiselect' | 'checkbox' | 'file' | 'hidden' | 'linkPicker';
  options?: string[]; optionsFrom?: OptFrom | OptFrom[] | { tabs: true }; hideInTable?: boolean; group?: string; readonly?: boolean; step?: string; storeIn?: string;
}
interface OptFrom { module: string; valueKey: string }
export interface QcTab { label: string; icon?: string; adminOnly?: boolean; cols: QcCol[];
  /** The section's fields in the order and under the headings of its printed form sheet (from src/qc/_groups.json). */
  sheet?: [string, string[]][] }
export interface QcConfig {
  module: string; source: string; synced_at: string; SPECIAL?: Record<string, string>;
  MODULE_CONFIG: Record<string, QcTab>; TAB_GROUPS: { label: string; tabs: string[] }[];
  TAB_META: Record<string, { label: string; icon?: string }>; TAB_DESCRIPTIONS: Record<string, string>;
  NESTED_TABS: Record<string, string[]>; JB_SECTION_ORDER: [string, string][];
}
export interface QcFile { path: string; name: string; size: number; type: string }
export interface QcRecord {
  id: string; org_id: string; project_id: string; module: string; tab: string; data: Record<string, unknown>; parent_id: string | null;
  created_by: string | null; updated_by: string | null; created_at: string; updated_at: string;
}

/** Hang each section's form-sheet headings on its tab, so a long record reads in the same blocks as the paper form. */
function withSheets(cfg: QcConfig): QcConfig {
  const g = (SHEET_GROUPS as unknown as Record<string, Record<string, [string, string[]][]>>)[cfg.module];
  if (g) for (const [tab, sheet] of Object.entries(g)) if (cfg.MODULE_CONFIG[tab]) cfg.MODULE_CONFIG[tab]!.sheet = sheet;
  return cfg;
}

export const QC_MODULES: Record<string, { name: string; load: () => Promise<QcConfig> }> = {
  welding_qc: { name: 'Welding QC', load: () => import('../qc/welding_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  electrical_qc: { name: 'Electrical QC', load: () => import('../qc/electrical_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  mechanical_qc: { name: 'Mechanical QC', load: () => import('../qc/mechanical_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  turnaround_qc: { name: 'Turnaround & Outage QC', load: () => import('../qc/turnaround_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  shop_qc: { name: 'Fabrication Shop QC', load: () => import('../qc/shop_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  civil_qc: { name: 'Civil QC', load: () => import('../qc/civil_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  building_qc: { name: 'Building QC', load: () => import('../qc/building_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  residential_qc: { name: 'Residential QC', load: () => import('../qc/residential_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  hvac_plumbing_qc: { name: 'HVAC & Plumbing QC', load: () => import('../qc/hvac_plumbing_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  utility_td_qc: { name: 'Power Line & Substation QC', load: () => import('../qc/utility_td_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  gas_distribution_qc: { name: 'Gas Distribution QC', load: () => import('../qc/gas_distribution_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
  commissioning_qc: { name: 'Commissioning QC', load: () => import('../qc/commissioning_qc.json').then((m) => withSheets(m.default as unknown as QcConfig)) },
};

/** Tabs that are hand-built screens in the source apps, and where Draco handles them. */
export const SPECIAL_TABS: Record<string, { label: string; where: 'project' | 'forms' | 'turnover' | 'drawings' | 'later' }> = {
  info: { label: 'Project Information', where: 'project' }, forms: { label: 'Blank Forms', where: 'forms' }, turnover: { label: 'Turnover', where: 'turnover' },
  reports: { label: 'Reports', where: 'later' }, audit: { label: 'Audit', where: 'later' }, envCalendar: { label: 'Environmental Calendar', where: 'later' },
  voltsketch: { label: 'Electrical Drawings', where: 'drawings' },
};

/** A hand-built screen: one Draco knows, or one the source app has that is still being moved over. */
export function specialTab(cfg: QcConfig, k: string) {
  if (SPECIAL_TABS[k]) return SPECIAL_TABS[k];
  const label = cfg.SPECIAL?.[k];
  return label ? { label, where: 'later' as const } : undefined;
}

/** The fields that link a record to the Piping Drawings register. */
export const ISO_MATCH: Record<string, { field: string; kind: 'weld' | 'material' | 'flange'; byProject: boolean }> = {
  welds: { field: 'weld_id_number', kind: 'weld', byProject: true },
  materials: { field: 'heat_number', kind: 'material', byProject: false },
  flangeMap: { field: 'flange_no', kind: 'flange', byProject: true },
};

export const tableCols = (t: QcTab) => t.cols.filter((c) => !c.hideInTable && c.type !== 'hidden');
export const formCols = (t: QcTab) => t.cols.filter((c) => c.type !== 'hidden');
export function formGroups(t: QcTab) {
  const out: { title: string | null; cols: QcCol[] }[] = [];
  if (t.sheet) {
    const by = new Map(formCols(t).map((c) => [c.key, c])); const used = new Set<string>();
    for (const [title, keys] of t.sheet) { const cols = keys.map((k) => by.get(k)).filter((c): c is QcCol => !!c); cols.forEach((c) => used.add(c.key)); if (cols.length) out.push({ title, cols }); }
    const rest = formCols(t).filter((c) => !used.has(c.key)); if (rest.length) out.push({ title: 'Status and files', cols: rest });
    return out;
  }
  for (const c of formCols(t)) {
    if (c.group || !out.length) out.push({ title: c.group ?? null, cols: [] });
    out[out.length - 1].cols.push(c);
  }
  return out;
}

/** Choices for a select: its own list, or values taken from records on other tabs (e.g. WPS numbers). */
export function optionsFor(c: QcCol, recs: QcRecord[], cfg: QcConfig, extra: Record<string, string[]> = {}): string[] {
  if (c.options) return c.options;
  const of = c.optionsFrom; if (!of) return [];
  if ('tabs' in of) return Object.entries(cfg.MODULE_CONFIG).map(([, t]) => t.label);
  const list = Array.isArray(of) ? of : [of];
  const vals = new Set<string>();
  for (const o of list) {
    for (const r of recs) if (r.tab === o.module) { const v = r.data[o.valueKey]; if (v) vals.add(String(v)); }
    for (const v of extra[o.module] ?? []) vals.add(v);
  }
  return ['', ...[...vals].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))];
}

export function display(c: QcCol, v: unknown): string {
  if (v == null || v === '') return '';
  if (c.type === 'checkbox') return v ? 'Yes' : '';
  if (c.type === 'file') { const f = v as QcFile | QcFile[]; return (Array.isArray(f) ? f : [f]).map((x) => x?.name).filter(Boolean).join(', '); }
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

/** A record's title: its first table column. */
export const recordTitle = (t: QcTab, r: QcRecord) => display(tableCols(t)[0] ?? t.cols[0], r.data[(tableCols(t)[0] ?? t.cols[0])?.key]) || '(untitled)';

export function toCsv(t: QcTab, rows: QcRecord[]) {
  const cols = formCols(t).filter((c) => c.type !== 'linkPicker');
  const esc = (s: string) => (/[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s);
  return [cols.map((c) => esc(c.label)).join(','), ...rows.map((r) => cols.map((c) => esc(display(c, r.data[c.key]))).join(','))].join('\r\n');
}

export async function uploadQcFile(r: Pick<QcRecord, 'org_id' | 'project_id' | 'id'>, f: File): Promise<QcFile> {
  const safe = f.name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-120) || 'file';
  const path = `${r.org_id}/${r.project_id}/${r.id}/${Date.now().toString(36)}-${safe}`;
  const { error } = await supabase.storage.from('qc-files').upload(path, f, { contentType: f.type || 'application/octet-stream' });
  if (error) throw error;
  return { path, name: f.name, size: f.size, type: f.type };
}
