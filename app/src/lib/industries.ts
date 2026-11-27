import { supabase } from './supabase';

export interface Industry { key: string; name: string; parent_key: string | null; description: string | null; sort_order: number }
export interface IndustryModule { industry_key: string; module_key: string; recommended: boolean; sort_order: number }
export interface CatalogModule {
  key: string; name: string; category: string; status: string;
  standalone_url: string | null; description: string | null; sold_separately: boolean; company_wide: boolean;
}

/** Areas of the "Every company" section, in order (modules.category of company-wide modules). */
export const COMPANY_AREAS = ['Business', 'Projects', 'People & equipment', 'Quality & materials'];

export interface IndustryCatalog {
  industries: Industry[];
  links: IndustryModule[];
  modules: CatalogModule[];
}

export async function loadIndustryCatalog(): Promise<IndustryCatalog> {
  const [i, l, m] = await Promise.all([
    supabase.from('industries').select('key,name,parent_key,description,sort_order').eq('active', true).order('sort_order'),
    supabase.from('industry_modules').select('industry_key,module_key,recommended,sort_order').order('sort_order'),
    supabase.from('modules').select('key,name,category,status,standalone_url,description,sold_separately,company_wide,sort_order').neq('status', 'retired').order('sort_order'),
  ]);
  return { industries: i.data ?? [], links: l.data ?? [], modules: m.data ?? [] };
}

/** Top-level industries with their sectors (Oil & Gas → Upstream / Midstream / Downstream). */
export function industryTree(list: Industry[]) {
  return list.filter((i) => !i.parent_key).map((top) => ({
    ...top, sectors: list.filter((s) => s.parent_key === top.key),
  }));
}

/** Display label: "Oil & Gas · Midstream" for a sector, the name for an industry. */
export function industryLabel(list: Industry[], key: string) {
  const i = list.find((x) => x.key === key);
  if (!i) return key;
  const parent = i.parent_key ? list.find((x) => x.key === i.parent_key) : null;
  return parent ? `${parent.name} · ${i.name}` : i.name;
}

/** Modules recommended for the chosen industries, company-wide ones included (coming-soon ones too: picks feed the quote). */
export function recommendedFor(cat: IndustryCatalog, chosen: string[]) {
  const keys = new Set(cat.links.filter((l) => chosen.includes(l.industry_key) && l.recommended).map((l) => l.module_key));
  return cat.modules.filter((m) => keys.has(m.key)).map((m) => m.key);
}
