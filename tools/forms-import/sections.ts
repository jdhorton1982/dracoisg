// Writes one form per QC section that has no named form yet, from the section's own fields.
// Run from app/: npx esbuild ../tools/forms-import/sections.ts --bundle --platform=node --format=esm --outfile=./f-tmp.mjs && node f-tmp.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { FORM_LIBRARY, type FormDef, type FormField } from '../../app/src/lib/formLibrary';
const MODS = (process.argv[2] ?? 'building_qc,civil_qc,commissioning_qc,gas_distribution_qc,hvac_plumbing_qc,residential_qc,utility_td_qc').split(',');
const dir = 'src/qc/';
const STOP = new Set(['and', 'the', 'of', 'record', 'records', 'report', 'reports', 'log', 'logs', 'list', 'test', 'tests', 'inspection', 'inspections', 'form', 'check', 'checks', 'sheet', 'data', 'qc']);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ing|s)$/, ''));
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const base = FORM_LIBRARY.filter((f) => !f.key.includes('.s_'));
const out: FormDef[] = []; const report: string[] = ['Module,Group,Section,Form,Source'];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const mod = file.replace('.json', ''); const cfg = JSON.parse(readFileSync(dir + file, 'utf8')); const forms = base.filter((f) => f.module === mod);
  const prefixes = new Set(FORM_LIBRARY.map((f) => f.prefix));
  for (const g of cfg.TAB_GROUPS) for (const k of [...g.tabs, ...g.tabs.flatMap((t: string) => cfg.NESTED_TABS?.[t] ?? [])]) {
    const t = cfg.MODULE_CONFIG[k]; if (!t) continue; const w = words(t.label);
    let best = '', score = 0; for (const f of forms) { const fw = words(f.name); const sc = w.filter((x) => fw.some((y) => y === x || (x.length > 4 && (y.startsWith(x) || x.startsWith(y))))).length / Math.max(1, w.length); if (sc > score) { score = sc; best = f.name; } }
    const q = (x: string) => `"${x.replace(/"/g, '""')}"`;
    if (score >= 0.5) { report.push([mod, g.label, t.label, best, 'Existing form'].map(q).join(',')); continue; }
    if (!MODS.includes(mod)) { report.push([mod, g.label, t.label, '', 'None yet'].map(q).join(',')); continue; }
    const fields: FormField[] = []; const used = new Set<string>(); let half = 0;
    for (const c of t.cols as { key: string; label: string; type?: string; options?: string[]; optionsFrom?: unknown; group?: string }[]) {
      if (c.type === 'hidden' || c.type === 'file' || c.type === 'linkPicker') continue;
      if (c.group) fields.push({ id: `sec_${fields.length}`, type: 'section', label: c.group.slice(0, 200) });
      let id = snake(c.key).slice(0, 56) || 'f'; while (used.has(id)) id += '_2'; used.add(id);
      const opts = (c.options ?? []).filter(Boolean); const label = c.label.slice(0, 200);
      if (c.type === 'textarea') fields.push({ id, type: 'textarea', label });
      else if (c.type === 'checkbox') fields.push({ id, type: 'checkbox', label });
      else if (c.type === 'multiselect' && opts.length) fields.push({ id, type: 'multi', label, options: opts });
      else if (c.type === 'select' && !c.optionsFrom && opts.length && opts.length <= 8) { const lo = opts.map((o) => o.toLowerCase());
        fields.push(lo.length === 2 && lo.includes('yes') && lo.includes('no') ? { id, type: 'yesno', label, width: 'half' } : { id, type: 'picklist', label, options: opts, ...(opts.join('').length <= 22 ? { width: 'half' as const } : {}) }); }
      else fields.push({ id, type: c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text', label, width: 'half' });
      half++;
    }
    if (!half) { report.push([mod, g.label, t.label, '', 'No fields to put on a form'].map(q).join(',')); continue; }
    fields.push({ id: 'remarks_form', type: 'textarea', label: 'Remarks' }, { id: 'sig_recorded', type: 'signature', label: 'Recorded by', required: true }, { id: 'sig_reviewed', type: 'signature', label: 'Reviewed by', required: false });
    const name = /(record|report|log|list|register|inspection|inspections|test|tests|checklist|plan|survey|sheet|permit|permits)s?$/i.test(t.label.trim()) ? t.label.trim() : `${t.label.trim()} Record`;
    let px = t.label.replace(/[^A-Za-z0-9 ]+/g, ' ').split(' ').filter(Boolean).map((x: string) => x[0]!.toUpperCase()).join('').slice(0, 4); if (px.length < 2) px = t.label.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
    const pm = mod.split('_').map((x) => x[0]!.toUpperCase()).join('').replace(/Q$/, ''); px = `${pm}${px}`.slice(0, 7); let n = 2; let pp = px; while (prefixes.has(pp)) pp = `${px}${n++}`; prefixes.add(pp);
    let key = `${mod}.s_${snake(k).slice(0, 36)}`; while (out.some((f) => f.key === key)) key += '2';
    out.push({ key, module: mod, name: name.slice(0, 160), prefix: pp, version: '1', description: String(cfg.TAB_DESCRIPTIONS?.[k] ?? `${g.label}: ${t.label}`).slice(0, 300), fields });
    report.push([mod, g.label, t.label, name, 'New form from the section'].map(q).join(','));
  }
}
for (const f of out) if (!/^[a-z0-9_]{2,40}\.[a-z0-9_]{2,40}$/.test(f.key)) throw new Error('bad key ' + f.key);
writeFileSync('src/lib/formLibrarySections.json', JSON.stringify(out));
writeFileSync('/tmp/fo/forms-by-section.csv', report.join('\n'));
const by: Record<string, number> = {}; for (const f of out) by[f.module] = (by[f.module] ?? 0) + 1;
console.log(out.length, JSON.stringify(by), 'none-left', report.filter((r) => r.endsWith('"None yet"')).length, 'nofields', report.filter((r) => r.includes('No fields')).length);
