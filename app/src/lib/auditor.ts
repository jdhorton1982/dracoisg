// Project Auditor: Draco's own checks over a project's records, run before turnover.
// Every check is a plain rule over what is on file; nothing here guesses. A finding
// carries a fingerprint so running the audit again updates it instead of adding a copy.
import { supabase } from './supabase';
import { QC_MODULES, display, optionsFor, recordTitle, tableCols, type QcCol, type QcConfig, type QcFile, type QcRecord, type QcTab } from './qc';
import { gather, type Book } from './turnover';

export type Severity = 'high' | 'medium' | 'low';
export interface NewFinding { fingerprint: string; severity: Severity; area: string; title: string; detail: string; module?: string; tab?: string; record_id?: string }
export interface Finding extends NewFinding { id: string; project_id: string; source: 'check' | 'assistant'; status: 'open' | 'cleared' | 'accepted'; note: string | null; found_at: string; last_seen_at: string; closed_at: string | null }
export interface AuditRun { id: string; source: 'check' | 'assistant'; summary: string | null; counts: { findings?: number; new?: number; cleared?: number }; created_at: string; created_by: string | null }
export interface AuditStats { records: number; forms: number; documents: number; modules: string[]; book: string | null }

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const has = (v: unknown) => !(v == null || v === '' || (Array.isArray(v) && !v.length));
const hasFile = (v: unknown) => { const f = v as QcFile | QcFile[] | null; return Array.isArray(f) ? f.some((x) => x?.path) : !!f?.path; };
const key = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const BAD = /^(fail|failed|reject|rejected|reject \/ replace|cutout|expired)$/i;
const OPEN = /^(open|pending|in review|information needed|re-shoot|repair|not started|in progress|draft|hold)$/i;
const EXPIRY = /expir|cal_due|next_due|due_date|valid_until|retest/i;

/** The checks that work on any QC section, from how the section is set up. */
function sectionChecks(mod: string, modName: string, cfg: QcConfig, tabKey: string, t: QcTab, rows: QcRecord[], all: QcRecord[], out: NewFinding[]) {
  const cols = t.cols.filter((c) => c.type !== 'hidden');
  const files = cols.filter((c) => c.type === 'file' && !/photo|picture|image/i.test(c.key));
  const first = tableCols(t)[0] ?? cols[0];
  const area = t.label;
  const add = (r: QcRecord, rule: string, severity: Severity, title: string, detail: string) =>
    out.push({ fingerprint: `${rule}:${r.id}`, severity, area, title, detail: `${modName} > ${t.label} > ${recordTitle(t, r)}: ${detail}`, module: mod, tab: tabKey, record_id: r.id });
  const seen = new Map<string, QcRecord>();
  for (const r of rows) {
    const d = r.data;
    if (first && !has(d[first.key])) add(r, 'noid', 'medium', `${first.label} is blank`, `the record has no ${first.label.toLowerCase()}, so nothing else can refer to it.`);
    else if (first && first.type !== 'select' && first.type !== 'date') {
      const k = key(d[first.key]); const dup = seen.get(k);
      if (dup) add(r, 'dup', 'medium', `Duplicate ${first.label.toLowerCase()}`, `the same ${first.label.toLowerCase()} is on file twice.`); else seen.set(k, r);
    }
    for (const c of files) if (!hasFile(d[c.key])) add(r, `nofile.${c.key}`, /mtr|cert|reader|nde|cal_|chart/i.test(c.key + tabKey) ? 'high' : 'medium', `${c.label} not attached`, `no ${c.label.toLowerCase()} is attached, so the turnover book has nothing to print for it.`);
    for (const c of cols) {
      const v = d[c.key];
      if (c.type === 'select' && /^(status|result|disposition|test_result|overall_result)$/.test(c.key)) {
        const s = String(v ?? '');
        if (BAD.test(s)) add(r, `bad.${c.key}`, 'high', `${c.label}: ${s}`, `marked ${s} and not closed out.`);
        else if (OPEN.test(s) || (tabKey === 'punchList' && /^in-service$/i.test(s))) add(r, `open.${c.key}`, 'medium', `${c.label}: ${s}`, `still ${s.toLowerCase()}.`);
        else if (!s && (c.options ?? []).some((o) => /^(pass|accept|accepted|closed|complete|completed)$/i.test(o)) && c.key !== 'disposition') add(r, `nores.${c.key}`, 'medium', `No ${c.label.toLowerCase()} recorded`, `${c.label.toLowerCase()} is blank.`);
      }
      if (c.type === 'date' && has(v) && EXPIRY.test(c.key)) {
        const s = String(v).slice(0, 10);
        if (s < today()) add(r, `exp.${c.key}`, 'high', `${c.label} has passed`, `${c.label.toLowerCase()} was ${s}.`);
        else if (s <= inDays(30)) add(r, `soon.${c.key}`, 'low', `${c.label} within 30 days`, `${c.label.toLowerCase()} is ${s}.`);
      }
      // a value picked from another section that is no longer on file there (a WPS, a drawing, a test plan)
      if (c.optionsFrom && !('tabs' in c.optionsFrom) && has(v) && typeof v === 'string') {
        const known = optionsFor(c, all, cfg).map(key);
        if (!known.includes(key(v))) add(r, `ref.${c.key}`, 'medium', `${c.label} not on file`, `refers to ${c.label} "${v}", which is not in ${refTabs(c, cfg)}.`);
      }
    }
  }
}
const refTabs = (c: QcCol, cfg: QcConfig) => { const of = c.optionsFrom as { module: string } | { module: string }[];
  return (Array.isArray(of) ? of : [of]).map((o) => cfg.MODULE_CONFIG[o.module]?.label ?? o.module).join(' or '); };

/** Checks that tie the welding sections together: welders, NDE, heat numbers, PWHT. */
function weldingChecks(mod: string, cfg: QcConfig, by: Map<string, QcRecord[]>, out: NewFinding[]) {
  const T = cfg.MODULE_CONFIG; const welds = by.get('welds') ?? [];
  if (!T.welds || !welds.length) return;
  const add = (r: QcRecord, rule: string, severity: Severity, area: string, title: string, detail: string) =>
    out.push({ fingerprint: `${rule}:${r.id}`, severity, area, title, detail: `Weld ${display(T.welds!.cols[0]!, r.data.weld_id_number) || '(no number)'}: ${detail}`, module: mod, tab: 'welds', record_id: r.id });
  const certs = by.get('certifications') ?? [];
  const certBy = new Map<string, QcRecord[]>();
  for (const c of certs) for (const k of [key(c.data.welder), key(c.data.welder_id)]) if (k) certBy.set(k, [...(certBy.get(k) ?? []), c]);
  // which welds a reader sheet covers: the sheets link to weld records
  const covered = new Map<string, QcRecord[]>();
  for (const s of by.get('ndeReaderSheets') ?? []) for (const id of (Array.isArray(s.data.welds_covered) ? s.data.welds_covered : []) as string[]) covered.set(id, [...(covered.get(id) ?? []), s]);
  const heats = new Set((by.get('materials') ?? []).map((m) => key(m.data.heat_number)).filter(Boolean));
  const pwht = (by.get('heatTreatments') ?? []).map((h) => key(h.data.joint_spool));
  for (const w of welds) {
    const d = w.data;
    for (const f of ['welder', 'welder_2', 'welder_3']) {
      const name = key(d[f]); if (!name) continue;
      const cs = certBy.get(name);
      if (T.certifications && !cs) add(w, `nocert.${f}`, 'high', 'Welder Certification', 'Welder has no qualification on file', `welder "${d[f]}" is not in Welder Certification.`);
      else if (cs && cs.every((c) => (has(c.data.expires) && String(c.data.expires).slice(0, 10) < String(d.date || today()).slice(0, 10)) || /^expired$/i.test(String(c.data.status ?? ''))))
        add(w, `expcert.${f}`, 'high', 'Welder Certification', 'Welder qualification had expired', `every qualification on file for "${d[f]}" had expired by the weld date.`);
    }
    if (!has(d.welder)) add(w, 'nowelder', 'high', 'Welds', 'No welder recorded', 'the weld has no welder.');
    if (!has(d.wps)) add(w, 'nowps', 'high', 'Welds', 'No WPS recorded', 'the weld has no welding procedure.');
    if (!has(d.date)) add(w, 'nodate', 'medium', 'Welds', 'No weld date', 'the weld has no date.');
    const pct = String(d.nde_pct ?? ''), method = String(d.nde_method ?? '');
    const sheets = covered.get(w.id) ?? [];
    if (T.ndeReaderSheets && pct === '100%' && method !== 'VT only' && !sheets.length)
      add(w, 'nonde', 'high', 'Reader Sheets', 'No reader sheet covers this weld', `the weld calls for 100% ${method || 'NDE'} and no reader sheet lists it.`);
    if (sheets.length && sheets.every((s) => /^(reject|repair|re-shoot)$/i.test(String(s.data.result ?? ''))) && !/^(repaired|cutout)$/i.test(String(d.status ?? '')))
      add(w, 'rejnde', 'high', 'Reader Sheets', 'Rejected NDE with no accepted re-shoot', 'every reader sheet for this weld is a reject, repair or re-shoot, and the weld is not marked repaired or cut out.');
    if (/^yes$/i.test(String(d.pwht_required ?? '')) && T.heatTreatments && !pwht.some((p) => p && (p.includes(key(d.weld_id_number)) || (has(d.spool_no) && p.includes(key(d.spool_no))))))
      add(w, 'nopwht', 'high', 'Heat Treatment', 'PWHT required, none on file', 'heat treatment is required and no heat treatment record names this weld or its spool.');
    for (const f of ['heat_number', 'heat_1', 'heat_2', 'heat_no_1', 'heat_no_2']) if (has(d[f]) && T.materials && !heats.has(key(d[f])))
      add(w, `noheat.${f}`, 'high', 'Materials', 'Heat number has no material record', `heat number "${d[f]}" is not in Materials, so there is no MTR behind it.`);
  }
  const techs = new Map((by.get('ndeTechCerts') ?? []).map((t) => [key(t.data.technician_name), t]));
  if (T.ndeTechCerts) for (const s of by.get('ndeReaderSheets') ?? []) {
    const name = key(s.data.technician); if (!name) continue; const t = techs.get(name);
    const p = { module: mod, tab: 'ndeReaderSheets', record_id: s.id, area: 'Technician Certification' };
    if (!t) out.push({ ...p, fingerprint: `notech:${s.id}`, severity: 'medium', title: 'NDE technician has no certification on file', detail: `Reader sheet ${s.data.report_no ?? ''}: technician "${s.data.technician}" is not in Technician Certification.` });
    else if (has(t.data.cert_expiry) && String(t.data.cert_expiry).slice(0, 10) < String(s.data.date || today()).slice(0, 10))
      out.push({ ...p, fingerprint: `exptech:${s.id}`, severity: 'high', title: 'NDE technician certification had expired', detail: `Reader sheet ${s.data.report_no ?? ''}: "${s.data.technician}" was certified until ${String(t.data.cert_expiry).slice(0, 10)}.` });
  }
}

/** Run every check on one project. Reads through the signed-in person's own access. */
export async function runChecks(project: { id: string; org_id: string }, moduleKeys: string[]): Promise<{ findings: NewFinding[]; stats: AuditStats }> {
  const out: NewFinding[] = [];
  const [qc, forms, docs, pm, books] = await Promise.all([
    supabase.from('qc_records').select('*').eq('project_id', project.id).limit(20000),
    supabase.from('form_records').select('id,number,template_name,status,result,module_key').eq('project_id', project.id).neq('status', 'void'),
    supabase.from('documents').select('id,doc_number,title,doc_type,status,current_revision_id').eq('project_id', project.id),
    supabase.from('pm_records').select('id,kind,number,title,status,due_on').eq('project_id', project.id),
    supabase.from('turnover_books').select('*').eq('project_id', project.id).order('updated_at', { ascending: false })]);
  for (const r of [qc, forms, docs, pm, books]) if (r.error) throw r.error;
  const recs = (qc.data ?? []) as QcRecord[];
  const mods = [...new Set(recs.map((r) => r.module))].filter((m) => QC_MODULES[m] && (!moduleKeys.length || moduleKeys.includes(m)));
  for (const m of mods) {
    const cfg = await QC_MODULES[m]!.load(); const mine = recs.filter((r) => r.module === m);
    const by = new Map<string, QcRecord[]>(); for (const r of mine) by.set(r.tab, [...(by.get(r.tab) ?? []), r]);
    for (const [tab, rows] of by) { const t = cfg.MODULE_CONFIG[tab]; if (t) sectionChecks(m, QC_MODULES[m]!.name, cfg, tab, t, rows, mine, out); }
    weldingChecks(m, cfg, by, out);
  }
  for (const f of (forms.data ?? []) as { id: string; number: string; template_name: string; status: string; result: string | null }[]) {
    if (f.result === 'fail') out.push({ fingerprint: `formfail:${f.id}`, severity: 'high', area: 'Forms', title: 'Form result is fail', detail: `${f.number} ${f.template_name} has a result of fail.`, record_id: f.id });
    if (f.status !== 'locked') out.push({ fingerprint: `formopen:${f.id}`, severity: 'medium', area: 'Forms', title: 'Form not signed and locked', detail: `${f.number} ${f.template_name} is ${f.status === 'submitted' ? 'waiting for sign-off' : 'still a draft'}; only locked forms go in the turnover book as final.`, record_id: f.id });
  }
  for (const d of (docs.data ?? []) as { id: string; doc_number: string | null; title: string; status: string; current_revision_id: string | null }[]) {
    const name = `${d.doc_number ? d.doc_number + ' ' : ''}${d.title}`;
    if (!d.current_revision_id) out.push({ fingerprint: `docempty:${d.id}`, severity: 'high', area: 'Documents', title: 'Document has no file', detail: `${name} is registered with no revision uploaded.`, record_id: d.id });
    else if (d.status === 'draft' || d.status === 'in_review') out.push({ fingerprint: `docdraft:${d.id}`, severity: 'medium', area: 'Documents', title: 'Document not approved', detail: `${name} is ${d.status === 'draft' ? 'a draft' : 'in review'}.`, record_id: d.id });
  }
  const PM_OPEN: Record<string, [string[], Severity, string]> = { rfi: [['Open'], 'medium', 'RFI still open'], deficiency: [['Open', 'Corrected'], 'high', 'Deficiency / punch item not verified'],
    closeout: [['Not Started', 'In Progress', 'Submitted'], 'medium', 'Closeout item not complete'], submittal: [['Not Submitted', 'Submitted', 'In Review', 'Resubmit', 'Rejected'], 'medium', 'Submittal not approved'],
    change: [['Pending', 'Submitted'], 'low', 'Change order not settled'] };
  for (const r of (pm.data ?? []) as { id: string; kind: string; number: string; title: string | null; status: string }[]) {
    const rule = PM_OPEN[r.kind]; if (rule && rule[0].includes(r.status))
      out.push({ fingerprint: `pm:${r.id}`, severity: rule[1], area: 'Project records', title: rule[2], detail: `${r.kind === 'rfi' ? 'RFI' : r.kind[0]!.toUpperCase() + r.kind.slice(1)} ${r.number}${r.title ? ' ' + r.title : ''} is ${r.status}.`, record_id: r.id });
  }
  const book = ((books.data ?? []) as Book[])[0];
  if (!book) out.push({ fingerprint: 'nobook', severity: 'medium', area: 'Turnover book', title: 'No turnover book started', detail: 'This project has no turnover book yet. Start one under the project\'s Turnover page so the audit can check each section has something in it.' });
  else {
    try {
      const g = await gather(book);
      for (const s of g.sections) if (!s.count) out.push({ fingerprint: `emptysec:${s.s.id}`, severity: 'medium', area: 'Turnover book', title: 'Turnover section is empty', detail: `"${s.s.title}" in ${book.name} has nothing in it. Add the records or take the section out of the book.` });
    } catch { /* the book could not be read; the other checks still stand */ }
  }
  return { findings: out, stats: { records: recs.length, forms: (forms.data ?? []).length, documents: (docs.data ?? []).length, modules: mods.map((m) => QC_MODULES[m]!.name), book: book?.name ?? null } };
}

export async function saveRun(projectId: string, findings: NewFinding[], summary: string) {
  // the server takes at most 2000 at a time
  const { error } = await supabase.rpc('save_audit_run', { p_project: projectId, p_source: 'check', p_summary: summary, p_findings: findings.slice(0, 2000) });
  if (error) throw error;
}
export async function loadFindings(projectId: string) {
  const [f, r] = await Promise.all([
    supabase.from('audit_findings').select('*').eq('project_id', projectId).order('found_at', { ascending: false }).limit(5000),
    supabase.from('audit_runs').select('*').eq('project_id', projectId).order('created_at', { ascending: false }).limit(10)]);
  if (f.error) throw f.error;
  return { findings: (f.data ?? []) as Finding[], runs: (r.data ?? []) as AuditRun[] };
}
export const SEV_ORDER: Severity[] = ['high', 'medium', 'low'];
export const SEV_LABEL: Record<Severity, string> = { high: 'Must fix', medium: 'Should fix', low: 'Check' };
