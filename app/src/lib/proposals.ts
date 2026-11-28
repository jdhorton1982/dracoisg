// Lists an AI assistant sent through the MCP connector for a person to review:
// schedule activities and submittal registers. Nothing here writes to the
// project until the reviewer adds it.
import { supabase } from './supabase';

export type Confidence = 'high' | 'medium' | 'low';
export interface SchedItem {
  code: string; name: string; wbs: string; start: string; finish: string; duration_days: number | null; milestone: boolean;
  predecessors: string[]; responsible: string; source: string; note: string; confidence: Confidence;
}
export interface SubItem {
  spec: string; para: string; title: string; type: string; review: string; sub: string; required: string; need_by: string;
  source: string; note: string; confidence: Confidence;
}
export interface Proposal<T> {
  id: string; project_id: string; kind: 'schedule' | 'submittals'; title: string; created_at: string; item_count: number;
  payload: { summary: string; items: T[]; questions: string[] };
}

const s = (v: unknown) => (typeof v === 'string' ? v : '');
const ymd = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(s(v)) ? s(v) : '');
const conf = (v: unknown): Confidence => (v === 'high' || v === 'medium' ? v : 'low');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

export async function loadProposals<T>(projectId: string, kind: 'schedule' | 'submittals'): Promise<Proposal<T>[]> {
  const { data, error } = await supabase.from('assistant_proposals').select('id,project_id,kind,title,created_at,item_count,payload')
    .eq('project_id', projectId).eq('kind', kind).eq('status', 'pending').order('created_at', { ascending: false });
  if (error) return [];   // the list is an extra; the page works without it
  return (data ?? []).map((r) => {
    const p = (r.payload ?? {}) as Record<string, unknown>;
    const items = arr(p.items).map((x) => { const i = (x ?? {}) as Record<string, unknown>;
      return kind === 'schedule'
        ? { code: s(i.code), name: s(i.name), wbs: s(i.wbs), start: ymd(i.start), finish: ymd(i.finish), duration_days: typeof i.duration_days === 'number' ? i.duration_days : null,
            milestone: i.milestone === true, predecessors: arr(i.predecessors).map(s).filter(Boolean), responsible: s(i.responsible), source: s(i.source), note: s(i.note), confidence: conf(i.confidence) }
        : { spec: s(i.spec), para: s(i.para), title: s(i.title), type: s(i.type), review: s(i.review), sub: s(i.sub), required: ymd(i.required), need_by: ymd(i.need_by),
            source: s(i.source), note: s(i.note), confidence: conf(i.confidence) }; });
    return { id: r.id, project_id: r.project_id, kind, title: r.title, created_at: r.created_at, item_count: r.item_count,
      payload: { summary: s(p.summary), items: items as T[], questions: arr(p.questions).map(s).filter(Boolean) } };
  });
}

export async function decideProposal(id: string, status: 'accepted' | 'dismissed', count = 0) {
  const { error } = await supabase.rpc('decide_assistant_proposal', { p_id: id, p_status: status, p_count: count });
  if (error) throw error;
}

const plus = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export interface Dated { start: string; finish: string; how: 'stated' | 'worked' | 'missing' }
/**
 * Dates for a proposed schedule. Stated dates are kept. An activity with only a
 * duration starts the day after its latest predecessor finishes (or on `startOn`
 * when it has none) and runs for that many calendar days. An activity with
 * neither a date nor a duration stays missing: the reviewer has to give it dates.
 */
export function scheduleDates(items: SchedItem[], startOn: string, existing: { code: string; finish_on: string }[]): Map<string, Dated> {
  const out = new Map<string, Dated>();
  const fin = new Map(existing.map((e) => [e.code.toLowerCase(), e.finish_on]));
  const inList = new Set(items.map((i) => i.code.toLowerCase()));
  const span = (i: SchedItem) => (i.milestone && !i.duration_days ? 0 : Math.max(1, i.duration_days ?? 1) - 1);
  const set = (i: SchedItem, d: Dated) => { out.set(i.code, d); if (d.how !== 'missing') fin.set(i.code.toLowerCase(), d.finish); };
  let todo = items.slice();
  for (let pass = 0; pass < items.length + 1 && todo.length; pass++) {
    const next: SchedItem[] = [];
    for (const i of todo) {
      const hasDur = i.duration_days !== null || i.milestone;
      if (i.start && i.finish) set(i, { start: i.start, finish: i.finish, how: 'stated' });
      else if (i.start && hasDur) set(i, { start: i.start, finish: plus(i.start, span(i)), how: 'worked' });
      else if (i.finish && hasDur) set(i, { start: plus(i.finish, -span(i)), finish: i.finish, how: 'worked' });
      else if (i.start || i.finish || !hasDur) set(i, { start: i.start, finish: i.finish, how: 'missing' });
      else {
        const preds = i.predecessors.map((c) => c.toLowerCase()).filter((c) => c !== i.code.toLowerCase() && (fin.has(c) || inList.has(c)));
        if (preds.some((c) => !fin.has(c))) {
          // A predecessor in this list has no dates yet: wait for it, unless it never will have any.
          if (preds.some((c) => !fin.has(c) && items.some((x) => x.code.toLowerCase() === c && out.get(x.code)?.how === 'missing'))) set(i, { start: '', finish: '', how: 'missing' });
          else next.push(i);
          continue;
        }
        const after = preds.map((c) => fin.get(c)!).sort().pop();
        const start = after ? plus(after, i.milestone && !i.duration_days ? 0 : 1) : startOn;
        if (!start) { set(i, { start: '', finish: '', how: 'missing' }); continue; }
        set(i, { start, finish: plus(start, span(i)), how: 'worked' });
      }
    }
    if (next.length === todo.length) { for (const i of next) set(i, { start: '', finish: '', how: 'missing' }); break; }   // a loop in the logic
    todo = next;
  }
  return out;
}

/** Numbers for new submittals, carrying on from the log's last one. */
export function numbersFrom(last: string, n: number): string[] {
  const m = last.match(/^(.*?)(\d+)\s*$/); const base = m ? parseInt(m[2]!, 10) : 0; const pre = m ? m[1]! : ''; const w = Math.max(3, m ? m[2]!.length : 3);
  return Array.from({ length: n }, (_, i) => pre + String(base + i).padStart(w, '0'));
}
