// The project photo gallery: every QC photo on a job in one place. Photos are
// not a table of their own -- they live with the record they prove (a QC
// record's data._photos, or a photo field on a form) -- so the gallery reads
// both and keeps a pointer back to the record each photo came from.

import { supabase } from './supabase';
import { asPhotos, type Photo } from './photos';
import { QC_MODULES, recordTitle, type QcConfig, type QcRecord } from './qc';
import type { FormRecord } from './forms';

export interface GalleryItem extends Photo {
  key: string;                       // unique within the gallery (record + path)
  source: 'qc' | 'form';
  module: string;                    // module key ('' for a form not filed under a module)
  moduleName: string;
  where: string;                     // "Field Density Tests FD-1" or "Hot Work Permit HWP-0004"
  recordId: string; tab?: string;
  when: string;                      // taken_at, else the record's date
}

const cfgs = new Map<string, QcConfig>();
async function cfgFor(m: string) { if (!cfgs.has(m) && QC_MODULES[m]) cfgs.set(m, await QC_MODULES[m]!.load()); return cfgs.get(m); }

export async function loadGallery(projectId: string): Promise<{ items: GalleryItem[]; error?: string }> {
  const [q, f] = await Promise.all([
    supabase.from('qc_records').select('id,module,tab,data,created_at').eq('project_id', projectId).not('data->_photos', 'is', null).limit(10000),
    supabase.from('form_records').select('id,module_key,template_name,number,schema,data,record_date,created_at,status').eq('project_id', projectId).neq('status', 'void').limit(5000),
  ]);
  if (q.error) return { items: [], error: q.error.message };
  if (f.error) return { items: [], error: f.error.message };
  const items: GalleryItem[] = [];

  for (const r of (q.data ?? []) as QcRecord[]) {
    const ph = asPhotos(r.data._photos); if (!ph.length) continue;
    const cfg = await cfgFor(r.module); const t = cfg?.MODULE_CONFIG[r.tab];
    const where = t ? `${t.label} ${recordTitle(t, r)}` : r.tab;
    for (const p of ph) items.push({ ...p, key: `${r.id}:${p.path}`, source: 'qc', module: r.module, moduleName: QC_MODULES[r.module]?.name ?? r.module,
      where, recordId: r.id, tab: r.tab, when: p.taken_at ?? r.created_at });
  }

  for (const r of (f.data ?? []) as Pick<FormRecord, 'id' | 'module_key' | 'template_name' | 'number' | 'schema' | 'data' | 'record_date' | 'created_at'>[]) {
    for (const fld of (r.schema?.fields ?? []).filter((x) => x.type === 'photo')) {
      for (const p of asPhotos(r.data?.[fld.id])) items.push({ ...p, key: `${r.id}:${p.path}`, source: 'form', module: r.module_key ?? '',
        moduleName: r.module_key ? (QC_MODULES[r.module_key]?.name ?? 'Forms') : 'Forms',
        where: `${r.template_name} ${r.number}`, caption: p.caption || fld.label, recordId: r.id, when: p.taken_at ?? r.record_date ?? r.created_at });
    }
  }
  items.sort((a, b) => b.when.localeCompare(a.when));
  return { items };
}

/** A local calendar day for grouping, e.g. 2026-11-27. */
export const dayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function filterGallery(items: GalleryItem[], o: { module?: string; from?: string; to?: string; q?: string }) {
  const q = o.q?.trim().toLowerCase();
  return items.filter((i) => (!o.module || (o.module === '_forms' ? i.source === 'form' : i.module === o.module && i.source === 'qc'))
    && (!o.from || dayOf(i.when) >= o.from) && (!o.to || dayOf(i.when) <= o.to)
    && (!q || `${i.caption ?? ''} ${i.name} ${i.where} ${i.moduleName} ${i.by ?? ''}`.toLowerCase().includes(q)));
}
