// The daily roll-up: everything entered into Draco on one day, by person and
// project, for the person to confirm and a manager to review. It is built from
// the audit log (which knows exactly who changed what and when) plus the photos
// and signatures stamped with that day, then resolved to readable titles.

import { supabase } from './supabase';
import { asPhotos } from './photos';
import { QC_MODULES, recordTitle, type QcConfig, type QcRecord } from './qc';
import { outcome, type Outcome } from './qcStatus';
import type { FormRecord } from './forms';

export type ItemKind = 'qc' | 'form' | 'sign' | 'photo' | 'doc' | 'log' | 'timesheet' | 'book' | 'other';
export interface RollItem {
  key: string; at: string; who: string | null; whoName: string; project_id: string | null;
  kind: ItemKind; action: string; area: string; title: string; detail: string; outcome: Outcome; count: number; link: string | null;
}
export interface Review { id: string; day: string; subject_id: string; kind: 'self' | 'admin'; reviewer_id: string; note: string | null; updated_at: string }
export interface Rollup { day: string; items: RollItem[]; reviews: Review[]; names: Map<string, string>; projects: Map<string, { name: string; number: string | null }>; error?: string; partial?: boolean }

const PM_LABEL: Record<string, string> = { submittal: 'Submittal', rfi: 'RFI', change: 'Change', transmittal: 'Transmittal', daily: 'Daily report', deficiency: 'Deficiency', closeout: 'Closeout' };
const TABLE_LABEL: Record<string, string> = { estimates: 'Estimate', sov_lines: 'Schedule of values', pay_apps: 'Pay application', employees: 'Employee', cert_payrolls: 'Certified payroll',
  proposals: 'Proposal', iso_drawings: 'Piping drawing', project_members: 'Project team', companies: 'Company', pm_record_files: 'Attachment', bid_packages: 'Bid package', daily_reviews: 'Roll-up review' };

/** Local midnight to local midnight, as ISO instants. */
export function dayBounds(day: string) { const s = new Date(`${day}T00:00:00`); const e = new Date(s); e.setDate(e.getDate() + 1); return [s.toISOString(), e.toISOString()] as const; }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => ymd(new Date());
export const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };

const cfgs = new Map<string, QcConfig>();
async function cfgFor(m: string) { if (!cfgs.has(m) && QC_MODULES[m]) cfgs.set(m, await QC_MODULES[m]!.load()); return cfgs.get(m); }

interface Audit { id: number; actor_id: string | null; action: string; target_type: string | null; target_id: string | null; details: Record<string, string>; created_at: string }

export async function loadRollup(orgId: string, day: string): Promise<Rollup> {
  const [s, e] = dayBounds(day);
  const [a, nm, pj, rv, qcPh, fm] = await Promise.all([
    supabase.from('audit_log').select('id,actor_id,action,target_type,target_id,details,created_at').eq('org_id', orgId).gte('created_at', s).lt('created_at', e).order('created_at').limit(5000),
    supabase.rpc('org_member_names', { p_org: orgId }),
    supabase.from('projects').select('id,name,number').eq('org_id', orgId),
    supabase.from('daily_reviews').select('id,day,subject_id,kind,reviewer_id,note,updated_at').eq('org_id', orgId).eq('day', day),
    // Photos are stamped with the time they were taken; the record may have been saved later.
    supabase.from('qc_records').select('id,project_id,module,tab,data,created_by,updated_by').eq('org_id', orgId).gte('updated_at', s).not('data->_photos', 'is', null).limit(3000),
    supabase.from('form_records').select('id,project_id,module_key,template_name,number,status,result,signatures,schema,data,created_by').eq('org_id', orgId).gte('updated_at', s).limit(3000),
  ]);
  const names = new Map(((nm.data ?? []) as { user_id: string; name: string }[]).map((x) => [x.user_id, x.name]));
  const byName = new Map([...names].map(([id, n]) => [n, id]));
  const projects = new Map(((pj.data ?? []) as { id: string; name: string; number: string | null }[]).map((p) => [p.id, { name: p.name, number: p.number }]));
  const audit = (a.data ?? []) as Audit[];
  const inDay = (iso?: string) => !!iso && iso >= s && iso < e;
  const who = (id: string | null) => (id && names.get(id)) || (id ? 'Someone' : 'System');

  // Resolve audit targets to titles, one query per table.
  const ids = (t: string) => [...new Set(audit.filter((x) => x.target_type === t && x.target_id && !x.action.endsWith('.delete')).map((x) => x.target_id!))];
  const pick = async <T,>(t: string, cols: string) => { const list = ids(t); if (!list.length) return new Map<string, T>();
    const { data } = await supabase.from(t).select(cols).in('id', list.slice(0, 1000)); return new Map(((data ?? []) as unknown as (T & { id: string })[]).map((r) => [r.id, r as T])); };
  const [qcs, forms, docs, revs, pms, tss, books] = await Promise.all([
    pick<QcRecord>('qc_records', 'id,project_id,module,tab,data'),
    pick<FormRecord>('form_records', 'id,project_id,module_key,template_name,number,status,result'),
    pick<{ title: string; doc_number: string | null; project_id: string | null; status: string }>('documents', 'id,title,doc_number,project_id,status'),
    pick<{ document_id: string; revision: string; file_name: string }>('document_revisions', 'id,document_id,revision,file_name'),
    pick<{ kind: string; number: string; title: string | null; status: string; project_id: string }>('pm_records', 'id,kind,number,title,status,project_id'),
    pick<{ week_ending: string; foreman: string | null; status: string; project_id: string }>('timesheets', 'id,week_ending,foreman,status,project_id'),
    pick<{ name: string; status: string; project_id: string; page_count: number | null }>('turnover_books', 'id,name,status,project_id,page_count'),
  ]);

  const items = new Map<string, RollItem>();
  const add = (it: Omit<RollItem, 'count' | 'whoName'>) => {
    const ex = items.get(it.key);
    if (ex) { ex.count += 1; if (it.at > ex.at) { ex.at = it.at; ex.detail = it.detail || ex.detail; ex.outcome = it.outcome ?? ex.outcome; } return; }
    items.set(it.key, { ...it, whoName: who(it.who), count: 1 });
  };
  const verb = (act: string, created: boolean) => act.endsWith('.delete') ? 'Deleted' : created ? 'Logged' : 'Updated';
  const createdToday = new Set(audit.filter((x) => x.action.endsWith('.insert')).map((x) => `${x.target_type}:${x.target_id}`));

  for (const x of audit) {
    const t = x.target_type ?? '', id = x.target_id ?? '', created = createdToday.has(`${t}:${id}`), del = x.action.endsWith('.delete');
    const v = verb(x.action, created), proj = x.details?.project ?? null;
    const k = `${x.actor_id}:${t}:${id}:${del ? 'd' : created ? 'c' : 'u'}`;
    if (t === 'qc_records') {
      const r = qcs.get(id); const cfg = r ? await cfgFor(r.module) : undefined; const tab = r && cfg?.MODULE_CONFIG[r.tab];
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: r?.project_id ?? proj, kind: 'qc', action: v,
        area: r ? (QC_MODULES[r.module]?.name ?? r.module) : 'QC', title: r && tab ? `${tab.label} ${recordTitle(tab, r)}` : del ? 'A QC record' : 'QC record',
        detail: r ? String(r.data.status ?? '') : '', outcome: r && tab ? outcome(tab, r) : null,
        link: r ? `/org/${orgId}/m/${r.module}?p=${r.project_id}&t=${r.tab}&o=${r.id}` : null });
    } else if (t === 'form_records') {
      const f = forms.get(id);
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: f?.project_id ?? proj, kind: 'form', action: v, area: 'Forms',
        title: f ? `${f.template_name} ${f.number}` : `Form ${x.details?.number ?? ''}`.trim(), detail: f ? f.status : x.details?.status ?? '',
        outcome: f?.result === 'fail' ? 'fail' : f?.result === 'pass' ? 'pass' : null,
        link: f?.project_id ? `/org/${orgId}/projects/${f.project_id}/forms?f=${f.id}` : f ? `/org/${orgId}/forms?f=${f.id}` : null });
    } else if (t === 'documents' || t === 'document_revisions') {
      const rv = t === 'document_revisions' ? revs.get(id) : undefined; const d = docs.get(rv?.document_id ?? id);
      add({ key: `${x.actor_id}:doc:${rv?.document_id ?? id}`, at: x.created_at, who: x.actor_id, project_id: d?.project_id ?? proj, kind: 'doc',
        action: rv ? `Uploaded rev ${rv.revision}` : v, area: 'Documents', title: d ? `${d.doc_number ? `${d.doc_number} ` : ''}${d.title}` : 'Document',
        detail: d?.status.replace('_', ' ') ?? '', outcome: null, link: d?.project_id ? `/org/${orgId}/projects/${d.project_id}/documents?open=${rv?.document_id ?? id}` : null });
    } else if (t === 'pm_records') {
      const p = pms.get(id);
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: p?.project_id ?? proj, kind: 'log', action: v, area: p ? PM_LABEL[p.kind] ?? p.kind : 'Project log',
        title: p ? `${p.number}${p.title ? ` ${p.title}` : ''}` : `${x.details?.kind ?? ''} ${x.details?.number ?? ''}`.trim(), detail: p?.status ?? '', outcome: null,
        link: p ? `/org/${orgId}/projects/${p.project_id}/log/${p.kind}` : null });
    } else if (t === 'timesheets') {
      const ts = tss.get(id);
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: ts?.project_id ?? proj, kind: 'timesheet', action: v, area: 'Timesheets',
        title: ts ? `Week ending ${ts.week_ending}${ts.foreman ? ` · ${ts.foreman}` : ''}` : 'Timesheet', detail: ts?.status ?? '', outcome: null,
        link: ts ? `/org/${orgId}/projects/${ts.project_id}/timesheets/${id}` : null });
    } else if (t === 'turnover_books') {
      const b = books.get(id);
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: b?.project_id ?? proj, kind: 'book', action: v, area: 'Turnover', title: b?.name ?? 'Turnover book',
        detail: b ? `${b.status}${b.page_count ? ` · ${b.page_count} pages` : ''}` : '', outcome: null, link: b ? `/org/${orgId}/projects/${b.project_id}/turnover/${id}` : null });
    } else if (t && t !== 'daily_reviews' && !t.startsWith('org') && !t.startsWith('creator')) {
      add({ key: k, at: x.created_at, who: x.actor_id, project_id: proj, kind: 'other', action: v, area: TABLE_LABEL[t] ?? t.replace(/_/g, ' '),
        title: x.details?.number ? `#${x.details.number}` : '', detail: x.details?.status ?? '', outcome: null, link: null });
    }
  }

  // Photos taken that day, per record and person.
  for (const r of (qcPh.data ?? []) as (QcRecord & { created_by: string | null })[]) {
    const ph = asPhotos(r.data._photos).filter((p) => inDay(p.taken_at)); if (!ph.length) continue;
    const cfg = await cfgFor(r.module); const tab = cfg?.MODULE_CONFIG[r.tab];
    const groups = new Map<string, typeof ph>(); for (const p of ph) { const k = p.by ?? ''; groups.set(k, [...(groups.get(k) ?? []), p]); }
    for (const [by, list] of groups) {
      const uid = byName.get(by) ?? r.updated_by ?? r.created_by;
      items.set(`photo:${r.id}:${by}`, { key: `photo:${r.id}:${by}`, at: list[list.length - 1]!.taken_at!, who: uid, whoName: by || who(uid), project_id: r.project_id, kind: 'photo',
        action: `${list.length} photo${list.length === 1 ? '' : 's'}`, area: QC_MODULES[r.module]?.name ?? r.module, title: tab ? `${tab.label} ${recordTitle(tab, r)}` : r.tab,
        detail: list.map((p) => p.caption).filter(Boolean).slice(0, 2).join('; '), outcome: null, count: list.length, link: `/org/${orgId}/m/${r.module}?p=${r.project_id}&t=${r.tab}&o=${r.id}` });
    }
  }
  // Signatures applied that day.
  for (const f of (fm.data ?? []) as FormRecord[]) {
    for (const sg of (f.signatures ?? []).filter((x) => inDay(x.at))) {
      const fld = f.schema?.fields?.find((x) => x.id === sg.field);
      items.set(`sign:${f.id}:${sg.field}`, { key: `sign:${f.id}:${sg.field}`, at: sg.at, who: sg.user_id ?? null, whoName: sg.name || who(sg.user_id ?? null), project_id: f.project_id,
        kind: 'sign', action: 'Signed', area: 'Forms', title: `${f.template_name} ${f.number}`, detail: fld?.label ?? sg.field, outcome: f.result === 'fail' ? 'fail' : f.result === 'pass' ? 'pass' : null, count: 1,
        link: f.project_id ? `/org/${orgId}/projects/${f.project_id}/forms?f=${f.id}` : `/org/${orgId}/forms?f=${f.id}` });
    }
  }

  const list = [...items.values()].sort((a, b) => a.at.localeCompare(b.at));
  return { day, items: list, reviews: (rv.data ?? []) as Review[], names, projects, error: a.error?.message, partial: audit.length >= 5000 };
}

export function summarize(items: RollItem[]) {
  const people = new Set(items.map((i) => i.who ?? i.whoName));
  return {
    entries: items.filter((i) => i.kind !== 'photo' && i.kind !== 'sign').length,
    people: people.size,
    projects: new Set(items.map((i) => i.project_id).filter(Boolean)).size,
    photos: items.filter((i) => i.kind === 'photo').reduce((n, i) => n + i.count, 0),
    signatures: items.filter((i) => i.kind === 'sign').length,
    fails: items.filter((i) => i.outcome === 'fail').length,
  };
}
