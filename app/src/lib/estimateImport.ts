// Bid documents on an estimate: upload, have them read, and turn what was found
// into estimate lines. Reading happens in the estimate-import edge function; this
// file never decides what a document says, only what to do with the answer.
import { supabase } from './supabase';
import { uploadRevision } from './docs';
import type { EstLine, Estimate } from './estimate';

export type Confidence = 'high' | 'medium' | 'low';
export interface FoundLine {
  div: string; div_name: string; desc: string; qty: number | null; unit: string;
  mat_unit: number | null; sub_unit: number | null; perform: 'Self' | 'Sub';
  source: string; quote: string; note: string; confidence: Confidence;
}
export interface FoundAssumption { type: 'Assumption' | 'Exclusion' | 'Clarification'; topic: string; text: string }
export interface ImportResult {
  doc_kind: 'bid_schedule' | 'specification' | 'drawing' | 'quote' | 'other'; summary: string; vendor: string;
  project: { name: string; owner: string; location: string; bid_due: string; duration_days: number | null; gsf: number | null };
  lines: FoundLine[]; assumptions: FoundAssumption[]; questions: string[]; truncated?: boolean;
}
export interface ImportRow {
  id: string; estimate_id: string; file_name: string; file_path: string; mime_type: string; size_bytes: number;
  status: 'reading' | 'done' | 'failed'; result: ImportResult | null; error: string | null;
  document_id: string | null; created_at: string;
}

export const KIND_LABEL: Record<ImportResult['doc_kind'], string> = {
  bid_schedule: 'Bid schedule', specification: 'Specification', drawing: 'Drawing', quote: 'Quote', other: 'Document' };
/** Where a won bid's file belongs in Document Control. */
const KIND_DOC_TYPE: Record<ImportResult['doc_kind'], string> = {
  bid_schedule: 'other', specification: 'specification', drawing: 'drawing', quote: 'correspondence', other: 'other' };

export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.csv,.docx,.txt';
export const MAX_FILE = 60 * 1024 * 1024;
const ext = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '');
const TEXT_EXT = new Set(['xlsx', 'csv', 'docx', 'txt']);
const READ_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', ...TEXT_EXT]);
export const canRead = (name: string) => READ_EXT.has(ext(name));

const MIME: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };
export const mimeOf = (f: { name: string; type?: string }) => MIME[ext(f.name)] ?? f.type ?? 'application/octet-stream';

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[]; error?: unknown };
    if (o.result !== undefined) return cell(o.result);            // a formula: its last computed value
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join('');
    if (o.text !== undefined) return cell(o.text);                // a hyperlink
    return '';
  }
  return String(v).replace(/[\t\r\n]+/g, ' ').trim();
};

/** A workbook as tab-separated text, one block per sheet, blank rows and trailing blanks dropped. */
export async function xlsxToText(buf: ArrayBuffer): Promise<string> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const vals = (row.values as unknown[]).slice(1).map(cell);
      while (vals.length && !vals[vals.length - 1]) vals.pop();
      if (vals.some(Boolean)) rows.push(`${n}\t${vals.join('\t')}`);
    });
    if (rows.length) out.push(`## Sheet: ${ws.name}\n(first column is the row number)\n${rows.join('\n')}`);
  });
  return out.join('\n\n');
}

/** The words of a Word file, paragraph by paragraph, table cells separated by tabs. */
export async function docxToText(buf: ArrayBuffer): Promise<string> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('That Word file could not be opened.');
  const text = xml
    .replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>\s*<\/w:tc>/g, '\t').replace(/<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Text for the files the reader takes as text; null for PDFs and images, which it reads as they are. */
export async function fileText(f: File): Promise<string | null> {
  const e = ext(f.name);
  if (!TEXT_EXT.has(e)) return null;
  const text = e === 'xlsx' ? await xlsxToText(await f.arrayBuffer()) : e === 'docx' ? await docxToText(await f.arrayBuffer()) : await f.text();
  if (!text.trim()) throw new Error(`${f.name} is empty.`);
  return text;
}

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('estimate-import', { body });
  if (!error) return data as Record<string, unknown>;
  // The function's own message is in the response body; the client's is just "non-2xx".
  const ctx = (error as { context?: unknown }).context;
  let msg = '';
  if (ctx instanceof Response) msg = String(((await ctx.json().catch(() => ({}))) as { error?: unknown }).error ?? '');
  throw new Error(msg || 'The file could not be read. Check your connection and try again.');
}

export async function readerConfigured(): Promise<boolean> {
  try { return !!(await call({ action: 'status' })).configured; } catch { return false; }
}

const safe = (s: string) => s.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^[._]+/, '').slice(-100) || 'file';

/** Upload one file onto the estimate and have it read. */
export async function readDocument(est: { id: string; org_id: string }, f: File): Promise<{ import_id: string; result: ImportResult }> {
  if (!canRead(f.name)) throw new Error(`${f.name}: use PDF, image, Excel, CSV, Word or text files.`);
  if (f.size > MAX_FILE) throw new Error(`${f.name} is over 60 MB.`);
  const text = await fileText(f);
  const type = mimeOf(f);
  const path = `${est.org_id}/${est.id}/${crypto.randomUUID()}-${safe(f.name)}`;
  const up = await supabase.storage.from('estimate-imports').upload(path, f, { contentType: type, upsert: false });
  if (up.error) throw new Error(`${f.name} could not be uploaded: ${up.error.message}`);
  const r = await call({ estimate_id: est.id, file: { name: f.name, path, type, size: f.size }, ...(text ? { text } : {}) });
  return { import_id: String(r.import_id), result: r.result as ImportResult };
}

export async function loadImports(estimateId: string): Promise<ImportRow[]> {
  const { data, error } = await supabase.from('estimate_imports')
    .select('id,estimate_id,file_name,file_path,mime_type,size_bytes,status,result,error,document_id,created_at')
    .eq('estimate_id', estimateId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as ImportRow[];
}

/** A found line the estimator has ticked, possibly after editing it. */
export interface Picked extends FoundLine { file: string }

/**
 * Add accepted lines and notes to an estimate. Pure: returns the changed parts.
 * - A division the estimate does not have yet is added, so no line lands in a division that is not listed.
 * - Item numbers carry on from the highest already used in that division.
 * - A line with no quantity goes in at 0, which prices at nothing and shows up in review; it is never guessed.
 * - Where the line came from goes in `basis`, so the estimate can be traced back to the document.
 */
export function mergeIntoEstimate(est: Estimate, picked: Picked[], notes: (FoundAssumption & { file: string })[], id: () => string = () => crypto.randomUUID()) {
  const divisions = [...(est.divisions ?? [])];
  const lines: EstLine[] = [...(est.lines ?? [])];
  const next: Record<string, number> = {};
  for (const l of lines) {
    const m = /-(\d+)$/.exec(l.item ?? ''); const n = m ? parseInt(m[1], 10) : 0;
    next[l.div] = Math.max(next[l.div] ?? 0, n, lines.filter((x) => x.div === l.div).length);
  }
  for (const p of picked) {
    const div = (p.div || '01').trim();
    if (!divisions.some((d) => d.div === div)) divisions.push({ div, name: p.div_name || `Division ${div}` });
    const n = (next[div] = (next[div] ?? 0) + 1);
    const sub = p.sub_unit ?? 0;
    lines.push({ id: id(), item: `${div}-${String(n).padStart(3, '0')}`, div, pkg: p.file, desc: p.desc,
      qty: p.qty ?? 0, unit: p.unit || 'EA', matUnit: p.mat_unit ?? 0, mhUnit: 0, craft: '', equipUnit: 0, subUnit: sub,
      perform: p.perform === 'Sub' || sub > 0 ? 'Sub' : 'Self',
      basis: [p.file, p.source, p.quote && `"${p.quote}"`].filter(Boolean).join(' · ') });
  }
  divisions.sort((a, b) => a.div.localeCompare(b.div, undefined, { numeric: true }));
  const have = new Set((est.assumptions ?? []).map((a) => `${a.type}|${String(a.text).trim().toLowerCase()}`));
  const assumptions = [...(est.assumptions ?? [])];
  for (const a of notes) {
    const k = `${a.type}|${a.text.trim().toLowerCase()}`;
    if (have.has(k)) continue;
    have.add(k); assumptions.push({ type: a.type, topic: a.topic || a.file, text: a.text });
  }
  return { divisions, lines, assumptions };
}

/**
 * A won bid's documents go to the project's Document Control. Each file is copied
 * across once; one that is already filed is skipped, so this is safe to run again.
 */
export async function fileToDocumentControl(orgId: string, projectId: string, estimateName: string, rows: ImportRow[],
  onStep?: (done: number, total: number) => void): Promise<{ filed: number; failed: string[] }> {
  const todo = rows.filter((r) => !r.document_id);
  // The same file may have been read more than once; file it once.
  const seen = new Set<string>(); const unique = todo.filter((r) => (seen.has(r.file_path) ? false : (seen.add(r.file_path), true)));
  let filed = 0; const failed: string[] = [];
  for (const [i, r] of unique.entries()) {
    onStep?.(i, unique.length);
    try {
      const dl = await supabase.storage.from('estimate-imports').download(r.file_path);
      if (dl.error || !dl.data) throw dl.error ?? new Error('missing');
      const file = new File([dl.data], r.file_name, { type: r.mime_type });
      const doc = await uploadRevision({ orgId, projectId, file, fileName: r.file_name, title: r.file_name,
        docType: KIND_DOC_TYPE[r.result?.doc_kind ?? 'other'], note: `Bid document from estimate "${estimateName}"` });
      for (const same of todo.filter((x) => x.file_path === r.file_path)) {
        const { error } = await supabase.rpc('mark_estimate_import_filed', { p_import: same.id, p_document: doc.document_id });
        if (error) throw error;
      }
      filed++;
    } catch { failed.push(r.file_name); }
  }
  onStep?.(unique.length, unique.length);
  return { filed, failed };
}
