// Form engine: load forms, check entries against acceptance criteria, and
// build the signed PDF that goes into the document register.
import { PDFDocument, StandardFonts, rgb, setCharacterSpacing, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { supabase } from './supabase';
import { libraryForm, type FormDef, type FormField } from './formLibrary';
import { asPhotos, photoBytes } from './photos';

export interface Signature { field: string; name: string; user_id: string; at: string; aal?: string; role?: string }
export interface FormRecord {
  id: string; org_id: string; project_id: string | null; module_key: string | null; template_source: 'library' | 'creator';
  template_key: string; template_name: string; template_version: string; schema: { fields: FormField[]; prefix?: string };
  number: string; title: string | null; record_date: string; status: 'draft' | 'submitted' | 'locked' | 'void'; result: 'pass' | 'fail' | 'n/a' | null;
  data: Record<string, unknown>; signatures: Signature[]; document_id: string | null; locked_at: string | null; void_reason: string | null;
  created_by: string | null; created_at: string; updated_at: string;
}
export interface AvailableForm { source: 'library' | 'creator'; key: string; name: string; module: string | null; version: string; prefix: string; fields: FormField[]; description?: string }

const N = (v: unknown) => (v === '' || v == null ? NaN : Number(v));

/** Fail reasons from acceptance criteria; missing required entries. */
export function evaluate(fields: FormField[], data: Record<string, unknown>) {
  const fails: string[] = [], missing: string[] = [];
  for (const f of fields) {
    const v = data[f.id];
    if (f.type === 'section' || f.type === 'signature' || f.type === 'hold_point') continue;
    const empty = v == null || v === '' || (Array.isArray(v) && (!v.length || v.every((row) => Array.isArray(row) ? row.every((c) => !c) : !row)));
    if (f.required && empty && f.type !== 'checkbox') missing.push(f.label);
    if (empty) continue;
    if (f.type === 'number') {
      const n = N(v);
      if (!isNaN(n) && ((f.min != null && n < f.min) || (f.max != null && n > f.max)))
        fails.push(`${f.label}: ${n}${f.unit ? ' ' + f.unit : ''} (allowed ${f.min != null ? f.min : '—'} to ${f.max != null ? f.max : '—'}${f.unit ? ' ' + f.unit : ''})`);
    }
    if (f.type === 'passfail' && v === 'fail') fails.push(f.label);
    if (f.type === 'yesno' && v === 'no' && f.required) fails.push(`${f.label}: No`);
  }
  const graded = fields.some((f) => f.type === 'passfail' || (f.type === 'number' && (f.min != null || f.max != null)) || f.type === 'yesno');
  return { fails, missing, result: (fails.length ? 'fail' : graded ? 'pass' : 'n/a') as 'pass' | 'fail' | 'n/a' };
}

export async function availableForms(orgId: string, module?: string): Promise<AvailableForm[]> {
  const { FORM_LIBRARY } = await import('./formLibrary');
  const lib: AvailableForm[] = FORM_LIBRARY.filter((f: FormDef) => !module || f.module === module).map((f: FormDef) => ({
    source: 'library', key: f.key, name: f.name, module: f.module, version: f.version, prefix: f.prefix, fields: f.fields, description: f.description }));
  const { data: ts } = await supabase.from('creator_templates').select('id,name,description,module_keys,current_version,status')
    .eq('org_id', orgId).eq('status', 'published');
  const own: AvailableForm[] = []; const replaced = new Set<string>();
  for (const t of (ts ?? []) as { id: string; name: string; description: string | null; module_keys: string[]; current_version: number }[]) {
    if (module && t.module_keys.length && !t.module_keys.includes(module)) continue;
    const { data: v } = await supabase.from('creator_template_versions').select('schema').eq('template_id', t.id).eq('version', t.current_version).maybeSingle();
    if (!v) continue;
    const schema = v.schema as { fields: FormField[]; replaces?: string };
    const std = schema.replaces ? lib.find((f) => f.key === schema.replaces) : undefined;
    if (std) replaced.add(std.key);
    own.push({ source: 'creator', key: t.id, name: t.name, module: module ?? t.module_keys[0] ?? std?.module ?? null, version: String(t.current_version),
      // A company's version of a standard form keeps its number series.
      prefix: std?.prefix ?? (t.name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 5).toUpperCase() || 'FRM'),
      fields: schema.fields ?? [], description: t.description ?? undefined });
  }
  // A published company version replaces the standard form it was customized from.
  return [...own, ...lib.filter((f) => !replaced.has(f.key))];
}

// ------------------------------------------------------------------ PDF
// The printed form follows the Hot Pass blank-forms look: title and document-control
// block over a heavy rule, small capital labels over a write-on line, boxed sections
// with a grey title bar, ruled grids, tick boxes for choices, and a signature strip.
// The same layout prints a filled record or a blank form to fill in by hand.
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/₂/g, '2').replace(/²/g, '2').replace(/Ω/g, 'ohm').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/[•·]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
const GREEN = rgb(0.06, 0.5, 0.25), RED = rgb(0.8, 0.12, 0.1), GREY = rgb(0.33, 0.33, 0.33), LINE = rgb(0.72, 0.72, 0.72), BAR = rgb(0.95, 0.95, 0.95), INK = rgb(0.07, 0.07, 0.07);
const CHOICE = new Set(['passfail', 'yesno', 'picklist', 'multi']);
/** Is this option ticked? A tick-many field keeps a list; the others keep one value. */
export const ticked = (v: unknown, o: string) => (Array.isArray(v) ? v.includes(o) : String(v ?? '') === o);
/** A table with fixed row names: its rows, first column the names, the rest what was entered. */
export const fixedRows = (f: FormField, v: unknown): string[][] => { const cols = f.columns ?? ['Item']; const d = Array.isArray(v) ? (v as string[][]) : [];
  return (f.rows ?? []).map((name, i) => cols.map((_, j) => (j === 0 ? name : String(d[i]?.[j] ?? '')))); };
const optionsOf = (f: FormField): { v: string; label: string }[] =>
  f.type === 'passfail' ? [{ v: 'pass', label: 'Pass' }, { v: 'fail', label: 'Fail' }, { v: 'na', label: 'N/A' }]
  : f.type === 'yesno' ? [{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }]
  : (f.options ?? []).map((o) => ({ v: o, label: o }));

type PdfOpts = { rec: FormRecord; orgName: string; projectLabel: string | null; logo?: ArrayBuffer | null; logoMime?: string | null;
  names: Map<string, string>; blank?: boolean; subtitle?: string;
  /** Blank forms only: put a typing field over every line, box and cell so the PDF can be filled on screen. */
  fillable?: boolean;
  /** Replaces the Form no. / Date / Status cells of the identity box (label, value), for sheets that are not numbered forms. */
  idCells?: [string, string][] };
export type FormPdfOpts = PdfOpts;
interface Grow { rows: number; lines: number; notes: number; xr?: number; xl?: number }   // xr / xl: this many grids / areas get one row more
interface Built { bytes: Uint8Array<ArrayBuffer> | null; pages: number; free: number; grids: number; areas: number; sigOnly: boolean }
/** Where a form is drawn when several go into one file (a form pack). `ns` keeps field names apart. */
interface Target { pdf: PDFDocument; ns: string }

/**
 * How much the grids and writing areas should grow so the form fills its sheet. The form is
 * laid out once to see how much of the last page is left, then again with that room handed
 * out, so the sign-off sits at the foot of the page instead of half way down an empty one.
 */
async function plan(o: PdfOpts): Promise<Grow> {
  const zero: Grow = { rows: 0, lines: 0, notes: 0 };
  let base = await build(o, zero);
  const off = { rows: 0, lines: 0 };
  // Only the sign-off spilled onto a new page: take a few blank rows out so it stays with the form.
  if (base.sigOnly && o.blank && base.grids + base.areas > 0) {
    for (const cut of [1, 2, 3]) {
      const r = await build(o, { rows: -cut, lines: -Math.min(cut, 2), notes: 0 });
      if (r.pages < base.pages) { base = r; off.rows = -cut; off.lines = -Math.min(cut, 2); break; }
    }
  }
  let g: Grow = { rows: off.rows, lines: off.lines, notes: 0 };
  if (base.free < 18 || base.sigOnly) return g;
  const fits = (r: Built) => r.pages === base.pages && !r.sigOnly;   // growing must never push the form onto another page
  const unit = (o.blank ? base.grids * 18 : 0) + base.areas * 15;
  if (!unit) {
    if (!o.blank || base.free < 70) return g;
    const t = { ...g, notes: base.free - 6 };
    return fits(await build(o, t)) ? t : g;
  }
  // whole rows for every grid and writing area, then one more each for as many as still fit
  let best = base;
  for (const f of [1, 0.9, 0.75, 0.5]) {
    const k = Math.floor((base.free * f) / unit); if (!k) break;
    const t: Grow = { rows: off.rows + (o.blank ? k : 0), lines: off.lines + (o.blank ? k : Math.min(k, 6)), notes: 0 };
    const r = await build(o, t);
    if (fits(r)) { best = r; g = t; break; }
  }
  if (o.blank && best.free >= 15) {
    let room = best.free - 2; const xr = Math.min(base.grids, Math.floor(room / 18)); room -= xr * 18; const xl = Math.min(base.areas, Math.floor(room / 15));
    if (xr || xl) { const t = { ...g, xr, xl }; if (fits(await build(o, t))) g = t; }
  }
  return g;
}

/** A filled record, or a blank form, as a full sheet. */
export async function formPdf(o: PdfOpts): Promise<Uint8Array<ArrayBuffer>> {
  return (await build(o, await plan(o), undefined, true)).bytes!;
}

async function build(o: PdfOpts, grow: Grow, target?: Target, final = false): Promise<Built> {
  const { rec } = o; const blank = !!o.blank; let nGrids = 0, nAreas = 0;
  const subtitle = o.subtitle ?? (rec.template_source === 'library' ? libraryForm(rec.template_key)?.description : undefined);
  const pdf = target?.pdf ?? await PDFDocument.create();
  if (!target) pdf.setTitle(blank ? `${rec.template_name} (blank form)` : `${rec.template_name} ${rec.number}`); if (!target) { pdf.setProducer('Draco Industrial Software'); pdf.setCreator('Draco form engine'); }
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold), italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  let logo: PDFImage | null = null;
  if (o.logo) try { logo = o.logoMime?.includes('png') ? await pdf.embedPng(o.logo) : await pdf.embedJpg(o.logo); } catch { logo = null; }
  const W = 612, H = 792, M = 34, CW = W - 2 * M, PAD = 7, FOOT = 50;
  let page: PDFPage = pdf.addPage([W, H]); let y = H - M;
  const ev = blank ? { result: 'n/a' as const, fails: [] as string[], missing: [] as string[] } : evaluate(rec.schema.fields, rec.data);
  const prefix = rec.schema.prefix || rec.number.split('-')[0] || 'FORM';

  // small capitals with letter-spacing, the label style used all over the form
  const capW = (t: string, size: number, f: PDFFont = font, sp = 0.55) => f.widthOfTextAtSize(t, size) + sp * t.length;
  const cap = (t: string, x: number, yy: number, size = 6.4, f: PDFFont = font, color = GREY, sp = 0.55) => {
    const u = safe(t).toUpperCase();
    page.pushOperators(setCharacterSpacing(sp)); page.drawText(u, { x, y: yy, size, font: f, color }); page.pushOperators(setCharacterSpacing(0));
  };
  const wrap = (t: string, f: PDFFont, size: number, max: number) => {
    const out: string[] = [];
    for (const para of safe(t).split('\n')) { let cur = ''; for (const w of para.split(' ')) { const tt = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(tt, size) > max && cur) { out.push(cur); cur = w; } else cur = tt; } out.push(cur); }
    return out;
  };
  // ---- typing fields (fillable blank forms)
  const fill = blank && !!o.fillable && final; const ns = target?.ns ?? ''; const used = new Set<string>();
  const fname = (n: string) => { let k = `${ns}${n}`.replace(/[^A-Za-z0-9_]/g, '_'); while (used.has(k)) k += '_'; used.add(k); return k; };
  const textField = (n: string, x: number, yy: number, w: number, h: number, value = '') => {
    if (!fill || w < 8) return;
    const tf = pdf.getForm().createTextField(fname(n)); if (value) tf.setText(safe(value));
    tf.addToPage(page, { x, y: yy, width: w, height: h, borderWidth: 0, font, textColor: INK }); tf.setFontSize(h < 12 ? 8 : 9);
  };
  const checkField = (n: string, x: number, yy: number) => { if (fill) pdf.getForm().createCheckBox(fname(n)).addToPage(page, { x: x + 1.1, y: yy + 1.1, width: 5.8, height: 5.8, borderWidth: 0, textColor: INK }); };   // inside the drawn box, so its border stays crisp
  const capWrap = (t: string, max: number, size = 6.4) => {
    const out: string[] = []; let cur = '';
    for (const w of safe(t).toUpperCase().split(' ')) { const tt = cur ? `${cur} ${w}` : w; if (capW(tt, size) > max && cur) { out.push(cur); cur = w; } else cur = tt; }
    out.push(cur); return out.slice(0, 3);
  };
  const fitCap = (t: string, max: number, size = 6.4) => { let u = safe(t).toUpperCase(); while (u.length > 3 && capW(u, size) > max) u = u.slice(0, -2); return u; };

  const header = (first: boolean) => {
    const top = y;
    // right: who controls the document
    const org = safe(o.orgName || 'Draco').toUpperCase(); let ry = top - 9;
    if (logo) { const s = Math.min(110 / logo.width, 30 / logo.height); page.drawImage(logo, { x: W - M - logo.width * s, y: top - logo.height * s, width: logo.width * s, height: logo.height * s }); ry = top - logo.height * s - 11; }
    const ow = capW(org, 9.5, bold, 1.4); cap(org, W - M - ow, ry, 9.5, bold, INK, 1.4);
    const dc = 'Document Control'; page.drawText(dc, { x: W - M - font.widthOfTextAtSize(dc, 7.5), y: ry - 12, size: 7.5, font, color: GREY });
    // left: title and what the form is for
    const titleMax = CW - Math.max(ow, 120) - 20; let size = first ? 15 : 11;
    const title = safe(rec.template_name).toUpperCase(); while (size > 9 && bold.widthOfTextAtSize(title, size) > titleMax) size -= 0.5;
    page.drawText(title, { x: M, y: top - size + 2, size, font: bold, color: INK });
    let ly = top - size - 9;
    if (first && subtitle) for (const ln of wrap(subtitle, font, 8, titleMax).slice(0, 2)) { page.drawText(ln, { x: M, y: ly, size: 8, font, color: GREY }); ly -= 10; }
    y = Math.min(ly, ry - 16) - 2;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.6, color: INK }); y -= 10;
    if (!first) return;
    // identity box: project, form number, date, status
    const cells: [string, string, number][] = [['Project', o.projectLabel ?? '', 0.42], ['Form no.', blank ? '' : rec.number, 0.2], ['Date', blank ? '' : rec.record_date, 0.16],
      [blank ? 'Sheet ___ of ___' : 'Status', blank ? '' : rec.status === 'locked' ? 'Signed and locked' : rec.status === 'void' ? 'VOID' : 'Draft', 0.22]];
    (o.idCells ?? []).slice(0, 3).forEach((c, i) => { cells[i + 1]![0] = c[0]; cells[i + 1]![1] = c[1]; });
    const bh = 30; page.drawRectangle({ x: M, y: y - bh, width: CW, height: bh, borderColor: INK, borderWidth: 0.8 });
    let cx = M;
    for (const [lab, val, fr] of cells) { const cw = CW * fr;
      if (cx > M) page.drawLine({ start: { x: cx, y }, end: { x: cx, y: y - bh }, thickness: 0.5, color: LINE });
      cap(lab, cx + 6, y - 10);
      if (fill && lab !== 'Sheet ___ of ___') textField(`_${lab}`, cx + 4, y - bh + 3, cw - 8, 13, val);
      else if (val) { let t = safe(val); while (t.length > 4 && bold.widthOfTextAtSize(t, 9) > cw - 12) t = t.slice(0, -2); page.drawText(t, { x: cx + 6, y: y - 23, size: 9, font: bold, color: INK }); }
      cx += cw; }
    y -= bh + 12;
  };
  let pageNo = 1, pageTop = 0;
  const footer = () => {
    page.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: LINE });
    page.drawText(safe(`${prefix}  |  Form v${rec.template_version}  |  Page ${pageNo}`), { x: M, y: 23, size: 7, font, color: GREY });
    const r = safe(blank ? `Blank form - ${o.orgName || 'Draco'}` : `${rec.number} - ${rec.status === 'locked' ? 'signed and locked' : 'generated'} in Draco ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    page.drawText(r, { x: W - M - font.widthOfTextAtSize(r, 7), y: 23, size: 7, font, color: GREY });
  };

  // ---- boxed sections: a grey title bar, then a border drawn round whatever was laid out inside
  let box: { top: number } | null = null;
  // The strip being laid out: the full width, or one half of a two-column block.
  let SX = M, SW = CW, inCol = false;
  const X = () => (box ? SX + PAD : SX), IW = () => (box ? SW - 2 * PAD : SW);
  const closeBox = () => { if (!box) return; y -= 3; page.drawRectangle({ x: SX, y, width: SW, height: box.top - y, borderColor: INK, borderWidth: 0.8 }); box = null; y -= 10; };
  const bar = (label: string) => {
    page.drawRectangle({ x: SX, y: y - 15, width: SW, height: 15, color: BAR });
    page.drawLine({ start: { x: SX, y: y - 15 }, end: { x: SX + SW, y: y - 15 }, thickness: 0.8, color: INK });
    cap(fitCap(label, SW - 14, 7), SX + PAD, y - 10.5, 7, bold, INK, 0.9);
  };
  const openBox = (label: string) => { box = { top: y }; bar(label); y -= 24; };
  const need = (h: number) => {
    if (y - h >= FOOT || inCol) return;
    const was = box; if (was) { page.drawRectangle({ x: M, y: y + 2, width: CW, height: was.top - y - 2, borderColor: INK, borderWidth: 0.8 }); box = null; }
    footer(); page = pdf.addPage([W, H]); pageNo++; y = H - M; header(false); pageTop = y;
    if (was) { box = { top: y }; y -= 9; }
  };
  header(true);

  if (ev.result !== 'n/a') {
    const c = ev.result === 'pass' ? GREEN : RED;
    page.drawRectangle({ x: M, y: y - 20, width: CW, height: 20, color: c, opacity: 0.08 }); page.drawRectangle({ x: M, y: y - 20, width: 3, height: 20, color: c });
    cap(ev.result === 'pass' ? 'Result: pass' : `Result: fail - ${ev.fails.length} item(s) outside acceptance`, M + 10, y - 13.5, 8, bold, c, 0.8);
    y -= 30;
  }

  const fields = rec.schema.fields.filter((f) => f.on_pdf !== false);
  const tick = (x: number, yy: number, on: boolean, color = INK) => {
    page.drawRectangle({ x, y: yy - 1.5, width: 8, height: 8, borderColor: INK, borderWidth: 0.8 });
    if (on) { page.drawLine({ start: { x: x + 1.6, y: yy + 0.2 }, end: { x: x + 6.4, y: yy + 5 }, thickness: 1.3, color }); page.drawLine({ start: { x: x + 1.6, y: yy + 5 }, end: { x: x + 6.4, y: yy + 0.2 }, thickness: 1.3, color }); }
  };
  /** Lay tick boxes out left to right, wrapping. Returns the height used; draws only when `draw`. */
  const ticks = (items: { label: string; on: boolean; color?: ReturnType<typeof rgb>; name?: string }[], x: number, w: number, yy: number, draw: boolean) => {
    let cx = x, rows = 1;
    for (const it of items) { const tw = 12 + font.widthOfTextAtSize(safe(it.label), 8.5) + 14;
      if (cx > x && cx + tw - 14 > x + w) { cx = x; rows++; }
      if (draw) { const ly = yy - (rows - 1) * 14; tick(cx, ly, it.on, it.color); if (it.name) checkField(it.name, cx, ly - 1.5); page.drawText(safe(it.label), { x: cx + 12, y: ly, size: 8.5, font: it.on ? bold : font, color: INK }); }
      cx += tw; }
    return rows * 14;
  };
  const labelOf = (f: FormField) => {
    const lim = f.type === 'number' && (f.min != null || f.max != null) ? ` - limit ${f.min ?? ''}${f.min != null && f.max != null ? ' to ' : f.max != null ? 'max ' : ' min'}${f.max ?? ''}` : '';
    return `${f.label}${f.unit ? ` (${f.unit})` : ''}${lim}`;
  };
  const useTicks = (f: FormField, w: number) => CHOICE.has(f.type) && optionsOf(f).length > 0 && (f.type === 'multi' || optionsOf(f).length <= 8 && ticks(optionsOf(f).map((x) => ({ label: x.label, on: false })), 0, w, 0, false) <= 28);
  /** One labelled write-on field. Measures when `draw` is false. */
  const cell = (f: FormField, x: number, w: number, draw: boolean): number => {
    const v = blank ? '' : rec.data[f.id];
    const labLines = capWrap(labelOf(f), w); const lh = (labLines.length - 1) * 8;
    if (draw) labLines.forEach((ln, j) => cap(ln, x, y - 6 - j * 8));
    if (useTicks(f, w)) {
      const sel = String(v ?? ''); const items = optionsOf(f).map((op) => ({ label: op.label, name: `${f.id}_${op.v}`, on: ticked(v, op.v) || (op.v === 'na' && sel === 'n/a'),
        color: f.type === 'passfail' ? (op.v === 'pass' ? GREEN : op.v === 'fail' ? RED : INK) : INK }));
      return 12 + lh + ticks(items, x, w, y - 20 - lh, draw) + 4;
    }
    let text = v == null || v === '' ? '' : String(v); let color: ReturnType<typeof rgb> | undefined;
    if (text && f.type === 'number') { const n = Number(v); if ((f.min != null && n < f.min) || (f.max != null && n > f.max)) color = RED; }
    if (text && f.type === 'passfail') { color = v === 'pass' ? GREEN : v === 'fail' ? RED : GREY; text = text.toUpperCase(); }
    if (text && f.type === 'yesno') text = v === 'yes' ? 'Yes' : 'No';
    const lines = text ? wrap(text, font, 9.5, w - 2) : [''];
    const h = 12 + lh + Math.max(1, lines.length) * 11 + 3;
    if (draw) { lines.forEach((ln, i) => page.drawText(ln, { x: x + 1, y: y - 19 - lh - i * 11, size: 9.5, font: color ? bold : font, color: color ?? INK }));
      page.drawLine({ start: { x, y: y - h + 1 }, end: { x: x + w, y: y - h + 1 }, thickness: 0.8, color: INK }); textField(f.id, x, y - h + 2, w, 13); }
    return h + 7;
  };
  const rowOf = (fs: FormField[]) => {
    const gap = 14, w = (IW() - gap * (fs.length - 1)) / fs.length;
    const h = Math.max(...fs.map((f, i) => cell(f, X() + i * (w + gap), w, false)));
    need(h); fs.forEach((f, i) => cell(f, X() + i * (w + gap), w, true)); y -= h;
  };
  /** A lined writing area under its own grey bar (description, corrective action, comments). */
  const area = (f: FormField) => {
    const v = blank ? '' : String(rec.data[f.id] ?? '');
    const lines = v ? wrap(v, font, 9.5, SW - 2 * PAD - 2) : [];
    const n = Math.max(lines.length, 2, (blank ? 4 : 2) + grow.lines + (nAreas < (grow.xl ?? 0) ? 1 : 0)); nAreas++;
    closeBox(); need(15 + Math.min(n, 4) * 15 + 12);
    box = { top: y }; bar(f.label); y -= 15;
    for (let i = 0; i < n; i++) { need(15); y -= 15; if (lines[i]) page.drawText(lines[i]!, { x: SX + PAD + 1, y: y + 3.5, size: 9.5, font, color: INK });
      page.drawLine({ start: { x: SX + PAD, y }, end: { x: SX + SW - PAD, y }, thickness: 0.4, color: LINE }); textField(`${f.id}_line${i + 1}`, SX + PAD, y + 1, SW - 2 * PAD, 13); }
    y -= 6; closeBox();
  };
  const grid = (f: FormField) => {
    const cols = f.type === 'people' ? ['Name', 'Company / craft', 'Signature'] : (f.columns ?? ['Item']);
    const fixed = f.type === 'table' && !!f.rows?.length;
    const data = fixed ? fixedRows(f, blank ? [] : rec.data[f.id]) : blank ? [] : ((rec.data[f.id] as string[][] | undefined) ?? []).filter((r) => r.some((c) => c));
    const rows = fixed ? data : [...data, ...Array.from({ length: Math.max(0, (blank ? Math.max(3, (f.minRows ?? (f.type === 'people' ? 8 : 6)) + grow.rows + (nGrids < (grow.xr ?? 0) ? 1 : 0)) : 1) - data.length) }, () => cols.map(() => ''))];
    const x0 = X(), tw = IW(), cw = tw / cols.length; nGrids++;
    need(34 + 16);
    // under its own section heading a table needs no second title
    if (!(box && f.label.trim().toLowerCase() === (cols[0] ?? '').trim().toLowerCase())) { cap(fitCap(f.label, tw), x0, y - 6); y -= 11; }
    const headLines = cols.map((c) => wrap(c.toUpperCase(), bold, 6.4, cw - 8)); const hh = Math.max(...headLines.map((l) => l.length)) * 8 + 8;
    const drawHead = () => { page.drawRectangle({ x: x0, y: y - hh, width: tw, height: hh, color: BAR, borderColor: INK, borderWidth: 0.8 });
      headLines.forEach((ls, i) => { if (i) page.drawLine({ start: { x: x0 + i * cw, y }, end: { x: x0 + i * cw, y: y - hh }, thickness: 0.8, color: INK });
        ls.forEach((ln, j) => page.drawText(ln, { x: x0 + i * cw + (cw - bold.widthOfTextAtSize(ln, 6.4)) / 2, y: y - 9 - j * 8, size: 6.4, font: bold, color: INK })); });
      y -= hh; };
    drawHead();
    let rn = 0;
    for (const r of rows) {
      rn++;
      const cells = cols.map((_, i) => wrap(String(r[i] ?? ''), font, 8.5, cw - 8));
      const h = Math.max(18, Math.max(...cells.map((c) => c.length)) * 10 + 8);
      if (y - h < FOOT) { need(h + hh); drawHead(); }
      page.drawRectangle({ x: x0, y: y - h, width: tw, height: h, borderColor: INK, borderWidth: 0.6 });
      cells.forEach((c, i) => { if (i) page.drawLine({ start: { x: x0 + i * cw, y }, end: { x: x0 + i * cw, y: y - h }, thickness: 0.6, color: INK });
        c.forEach((ln, j) => page.drawText(ln, { x: x0 + i * cw + 4, y: y - 12 - j * 10, size: 8.5, font, color: INK }));
        textField(`${f.id}_r${rn}_c${i + 1}`, x0 + i * cw + 1.5, y - h + 1.5, cw - 3, h - 3); });
      y -= h;
    }
    y -= 10;
  };

  const allBody = fields.filter((f) => f.type !== 'signature' && f.type !== 'hold_point' && f.type !== 'photo');
  const simple = (g?: FormField) => !!g && !['section', 'table', 'people', 'textarea', 'checkbox', 'multi'].includes(g.type);
  const lay = (body: FormField[]) => {
  let pending: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const f = body[i]!;
    // A section opens its box when its first field arrives; a writing area brings its own box, so a
    // section that starts with one does not draw an empty box above it.
    if (f.type === 'section') { closeBox(); pending = f.label; continue; }
    if (pending && f.type !== 'textarea') { need(70); openBox(pending); }
    pending = null;
    if (f.type === 'table' || f.type === 'people') { grid(f); continue; }
    if (f.type === 'textarea') { area(f); continue; }
    if (f.type === 'checkbox') {
      const run = [f]; while (body[i + 1]?.type === 'checkbox') run.push(body[++i]!);
      const items = run.map((c) => ({ label: c.label, name: c.id, on: !blank && !!rec.data[c.id] }));
      const h = ticks(items, X(), IW(), 0, false); need(h + 6); ticks(items, X(), IW(), y - 9, true); y -= h + 6; continue;
    }
    // short fields share a line: two halves side by side, or up to four in a row where the labels are short
    const next = body[i + 1];
    // a form brought over from paper keeps its rows: as many boxes across as the sheet had
    if (f.cols && simple(f)) {
      const run = [f]; while (run.length < f.cols && simple(body[i + 1]) && body[i + 1]!.cols === f.cols && !body[i + 1]!.br) run.push(body[++i]!);
      const gap = 14, w = (IW() - gap * (f.cols - 1)) / f.cols;
      const h = Math.max(...run.map((g, k) => cell(g, X() + k * (w + gap), w, false)));
      need(h); run.forEach((g, k) => cell(g, X() + k * (w + gap), w, true)); y -= h; continue;
    }
    if (f.width === 'half' && simple(next) && next!.width === 'half') {
      const run = [f, next!]; i++;
      while (run.length < 4 && simple(body[i + 1]) && body[i + 1]!.width === 'half' && simple(body[i + 2]) && body[i + 2]!.width === 'half' && run.length === 2
        && [...run, body[i + 1]!, body[i + 2]!].every((g) => !CHOICE.has(g.type) && labelOf(g).length <= 22)) { run.push(body[i + 1]!, body[i + 2]!); i += 2; }
      rowOf(run); continue;
    }
    // a checklist of pass / fail or yes / no items runs two to a row
    const yn = (g?: FormField) => !!g && (g.type === 'passfail' || g.type === 'yesno' || (g.type === 'picklist' && (g.options ?? []).length <= 4 && (g.options ?? []).join('').length <= 20)) && g.width !== 'half';
    if (yn(f) && yn(next)) { i++; rowOf([f, next!]); continue; }
    if (f.width === 'half') { const gap = 14, w = (IW() - gap) / 2; const h = cell(f, X(), w, false); need(h); cell(f, X(), w, true); y -= h; continue; }
    rowOf([f]);
  }
  closeBox();
  };
  // Rough height of a run of fields in one half, to decide whether a two-column block fits where it is.
  const guess = (fs: FormField[]) => { let h = 0, row = 0, per = 1;
    for (const f of fs) {
      if (f.type === 'section') { h += 40; row = 0; continue; }
      if (f.type === 'textarea') { h += (7 + grow.lines) * 15 + 34; row = 0; continue; }
      if (f.type === 'table' || f.type === 'people') { h += 50 + ((f.rows?.length ?? f.minRows ?? 6) + grow.rows + 1) * 18; row = 0; continue; }
      per = f.cols ?? (f.width === 'half' ? 2 : 1); if (row === 0 || f.br) { h += 42; row = 0; } row = (row + 1) % per;
    } return h + 16; };
  for (let i = 0; i < allBody.length;) {
    let j = i;
    if (!allBody[i]!.side) { while (j < allBody.length && !allBody[j]!.side) j++; lay(allBody.slice(i, j)); i = j; continue; }
    while (j < allBody.length && allBody[j]!.side) j++;
    const block = allBody.slice(i, j); i = j;
    const left = block.filter((f) => f.side === 'left'), right = block.filter((f) => f.side === 'right');
    const est = Math.max(guess(left), guess(right));
    if (!left.length || !right.length || est > H - M - FOOT - 70) { lay(block); continue; }   // too tall for one page: one after the other
    need(est);
    const gap = 10, half = (CW - gap) / 2, y0 = y;
    inCol = true; SW = half;
    SX = M; lay(left); const yl = y;
    y = y0; SX = M + half + gap; lay(right);
    y = Math.min(y, yl); inCol = false; SX = M; SW = CW;
  }

  // Photos: stored photos two to a row with captions; an older single photo kept inside the form prints full width
  if (!blank) for (const f of fields.filter((x) => x.type === 'photo')) {
    const val = rec.data[f.id];
    if (typeof val === 'string') {
      const m = val.match(/^data:image\/(png|jpe?g);base64,(.*)$/); if (!m) continue;
      const bytes = Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0));
      const img = m[1] === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      const s = Math.min(CW / img.width, 260 / img.height); need(img.height * s + 20);
      cap(f.label, M, y - 6); y -= 12;
      page.drawImage(img, { x: M, y: y - img.height * s, width: img.width * s, height: img.height * s }); y -= img.height * s + 12;
      continue;
    }
    const photos = asPhotos(val); if (!photos.length) continue;
    need(30); cap(`${f.label} (${photos.length})`, M, y - 6); y -= 14;
    const cw = (CW - 12) / 2; let col = 0, rowH = 0;
    for (const ph of photos) {
      const b = await photoBytes(ph.path); if (!b) continue;
      let img: PDFImage; try { img = await pdf.embedJpg(b); } catch { try { img = await pdf.embedPng(b); } catch { continue; } }
      const s = Math.min(cw / img.width, 200 / img.height), iw = img.width * s, ih = img.height * s;
      const capt = wrap(ph.caption || ph.name, font, 8, cw).slice(0, 2);
      const ch = ih + 8 + capt.length * 10 + 12;
      if (col === 0) need(ch);
      const cx = M + col * (cw + 12);
      page.drawImage(img, { x: cx + (cw - iw) / 2, y: y - ih, width: iw, height: ih });
      let ty = y - ih - 10; for (const ln of capt) { page.drawText(ln, { x: cx, y: ty, size: 8, font: bold }); ty -= 10; }
      if (ph.taken_at) page.drawText(safe(new Date(ph.taken_at).toLocaleString()), { x: cx, y: ty, size: 7, font, color: GREY });
      rowH = Math.max(rowH, ch);
      if (col === 1) { y -= rowH; rowH = 0; col = 0; } else col = 1;
    }
    if (col === 1) y -= rowH;
    y -= 6;
  }

  if (ev.fails.length) {
    need(24 + Math.min(ev.fails.length, 3) * 11); cap('Items outside acceptance', M, y - 7, 7, bold, RED, 0.9); y -= 14;
    for (const t of ev.fails) for (const ln of wrap(`- ${t}`, font, 8.5, CW)) { need(11); page.drawText(ln, { x: M, y: y - 8, size: 8.5, font, color: RED }); y -= 11; }
    y -= 8;
  }

  // Signature strip: three to a row, a heavy line to sign on with who and when underneath.
  // It sits at the foot of the sheet; whatever is left above it is what the grids and writing areas grow into.
  const sigs = fields.filter((f) => f.type === 'signature' || f.type === 'hold_point');
  const gap = 14, sw = (CW - 2 * gap) / 3;
  const sigH = Math.ceil(sigs.length / 3) * 60, foot = FOOT + sigH + 2;
  if (grow.notes >= 60 && y - grow.notes >= foot) {
    box = { top: y }; bar('Notes'); y -= 15;
    for (let n = Math.floor((grow.notes - 30) / 16); n > 0; n--) { y -= 16; page.drawLine({ start: { x: M + PAD, y }, end: { x: W - M - PAD, y }, thickness: 0.4, color: LINE }); textField(`_notes_line${n}`, M + PAD, y + 1, CW - 2 * PAD, 13); }
    y -= 6; closeBox();
  }
  const free = y - foot;
  if (free > 0) y = foot;
  // true when the sign-off is the only thing on the last page
  const emptyPage = pageNo > 1 && sigs.length > 0 && pageTop - (free + foot) < 2;
  let sigOnly = false;
  for (let i = 0; i < sigs.length; i += 3) {
    { const before = pageNo; need(58); if (pageNo > before && i === 0) sigOnly = true; } y -= 30;
    sigs.slice(i, i + 3).forEach((f, k) => {
      const x = M + k * (sw + gap); const s = blank ? undefined : rec.signatures.find((z) => z.field === f.id);
      if (s) { let nm = safe(s.name); while (nm.length > 4 && italic.widthOfTextAtSize(nm, 12) > sw - 4) nm = nm.slice(0, -2); page.drawText(nm, { x: x + 2, y: y + 4, size: 12, font: italic, color: INK }); }
      page.drawLine({ start: { x, y }, end: { x: x + sw, y }, thickness: 1.3, color: INK });
      const sl = capWrap(`${f.label}${f.type === 'hold_point' ? ' (hold point)' : ''} / date`, sw).slice(0, 2); sl.forEach((ln, j) => cap(ln, x, y - 9 - j * 8)); const so = (sl.length - 1) * 8;
      if (s) { const who = o.names.get(s.user_id);
        wrap(`Signed electronically ${s.at.slice(0, 16).replace('T', ' ')} UTC${s.role ? ' - ' + s.role : ''}${s.aal === 'aal2' ? ' - MFA verified' : ''}${who ? ' - ' + who : ''}`, font, 6.5, sw).slice(0, 2)
          .forEach((ln, j) => page.drawText(ln, { x, y: y - 18 - so - j * 8, size: 6.5, font, color: GREY })); }
      else if (!blank) page.drawText('Not signed', { x, y: y - 18 - so, size: 6.5, font, color: GREY });
    });
    y -= 30;
  }
  footer();
  return { bytes: target ? null : (await pdf.save()) as Uint8Array<ArrayBuffer>, pages: pageNo, free: Math.max(0, free), grids: nGrids, areas: nAreas, sigOnly: sigOnly || emptyPage };
}

const blankRec = (f: AvailableForm, orgId: string): FormRecord => ({ id: '', org_id: orgId, project_id: null, module_key: f.module, template_source: f.source, template_key: f.key,
  template_name: f.name, template_version: f.version, schema: { fields: f.fields, prefix: f.prefix }, number: f.prefix, title: null, record_date: '', status: 'draft', result: null, data: {},
  signatures: [], document_id: null, locked_at: null, void_reason: null, created_by: null, created_at: '', updated_at: '' });
interface BlankOpts { orgId: string; orgName: string; projectLabel?: string | null; logo?: ArrayBuffer | null; logoMime?: string | null; fillable?: boolean }
const blankOpts = (f: AvailableForm, o: BlankOpts): PdfOpts => ({ rec: blankRec(f, o.orgId), orgName: o.orgName, projectLabel: o.projectLabel ?? null, logo: o.logo, logoMime: o.logoMime,
  names: new Map(), blank: true, fillable: o.fillable !== false, subtitle: f.description });

/** The form with nothing filled in: print it and write on it, or type into it on screen. */
export function blankFormPdf(f: AvailableForm, o: BlankOpts) { return formPdf(blankOpts(f, o)); }

/**
 * Every form in a set as one file, behind a cover sheet that lists them: the form pack a crew
 * prints for a job, or fills in on a tablet. Each form starts on a fresh page.
 */
export async function formPackPdf(forms: AvailableForm[], o: BlankOpts & { title: string; groupOf?: (f: AvailableForm) => string }): Promise<Uint8Array<ArrayBuffer>> {
  // Typing fields are costly to build by the thousand: a pack of more than 20 forms is print-only.
  if (forms.length > 20) o = { ...o, fillable: false };
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${o.title} - ${o.orgName}`); pdf.setProducer('Draco Industrial Software'); pdf.setCreator('Draco form engine');
  const rows: { f: AvailableForm; pages: number }[] = [];
  for (let i = 0; i < forms.length; i++) {
    const f = forms[i]!, po = blankOpts(f, o);
    const r = await build(po, await plan(po), { pdf, ns: `f${i + 1}_` }, true);
    rows.push({ f, pages: r.pages });
  }
  // cover sheets go in last, in front, once the page counts are known
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 34, CW = W - 2 * M;
  let logo: PDFImage | null = null;
  if (o.logo) try { logo = o.logoMime?.includes('png') ? await pdf.embedPng(o.logo) : await pdf.embedJpg(o.logo); } catch { logo = null; }
  let page!: PDFPage, y = 0, at = 0;
  const cap = (t: string, x: number, yy: number, size: number, f: PDFFont, sp: number, color = INK) => {
    page.pushOperators(setCharacterSpacing(sp)); page.drawText(safe(t).toUpperCase(), { x, y: yy, size, font: f, color }); page.pushOperators(setCharacterSpacing(0)); };
  const colX = [M + 6, M + 34, M + CW - 150, M + CW - 62];
  const head = () => {
    page.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, color: BAR, borderColor: INK, borderWidth: 0.8 });
    ['No.', 'Form', 'Form no.', 'Sheets'].forEach((t, i) => cap(t, colX[i]!, y - 11, 6.6, bold, 0.7)); y -= 16;
  };
  const newPage = (first: boolean) => {
    page = pdf.insertPage(at++, [W, H]); y = H - M;
    if (first) {
      if (logo) { const s = Math.min(150 / logo.width, 44 / logo.height); page.drawImage(logo, { x: W - M - logo.width * s, y: y - logo.height * s, width: logo.width * s, height: logo.height * s }); }
      cap(o.orgName || 'Draco', M, y - 10, 9.5, bold, 2.2); y -= 40;
      page.drawText(safe(o.title).toUpperCase(), { x: M, y, size: 24, font: bold, color: INK }); y -= 12;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.6, color: INK }); y -= 20;
      const intro = `${rows.length} forms in one file${o.projectLabel ? ` for ${o.projectLabel}` : ''}. ${o.fillable === false ? 'Print the sheets you need.' : 'Print the sheets you need, or type into them on screen: every line, box and table cell is a field.'} `
        + 'They are the same forms Draco fills in, signs and files, so a paper record and a record in the app read the same.';
      let cur = ''; for (const w of safe(intro).split(' ')) { const t = cur ? `${cur} ${w}` : w; if (font.widthOfTextAtSize(t, 10) > CW && cur) { page.drawText(cur, { x: M, y, size: 10, font, color: GREY }); y -= 14; cur = w; } else cur = t; }
      page.drawText(cur, { x: M, y, size: 10, font, color: GREY }); y -= 26;
    } else { cap(`${o.title} - continued`, M, y - 10, 9.5, bold, 1.4); y -= 22; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.6, color: INK }); y -= 16; }
    head();
  };
  newPage(true);
  let group = '';
  rows.forEach(({ f, pages }, i) => {
    const g = o.groupOf?.(f) ?? '';
    if (y < 96) { page.drawRectangle({ x: M, y, width: CW, height: 0, borderColor: INK, borderWidth: 0.8 }); newPage(false); group = ''; }
    if (g && g !== group) { group = g; page.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, color: rgb(0.985, 0.985, 0.985) }); cap(g, colX[0]!, y - 11, 6.8, bold, 0.9); y -= 16;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE }); }
    let name = safe(f.name); while (name.length > 6 && font.widthOfTextAtSize(name, 10) > colX[2]! - colX[1]! - 10) name = name.slice(0, -2);
    page.drawText(String(i + 1), { x: colX[0]!, y: y - 13, size: 10, font, color: GREY });
    page.drawText(name, { x: colX[1]!, y: y - 13, size: 10, font: bold, color: INK });
    page.drawText(safe(f.prefix), { x: colX[2]!, y: y - 13, size: 9.5, font, color: INK });
    page.drawText(pages === 1 ? '1 side' : `${pages} sides`, { x: colX[3]!, y: y - 13, size: 9.5, font, color: INK });
    y -= 19; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
  });
  y -= 22;
  if (y > 110) {
    const notes = ['Printing. Use Letter paper at 100 % (not "fit to page") with headers and footers off. Every form starts on a fresh page; two-sided forms are laid out front then back.',
      'These forms are records, not certifications. Filling one in does not inspect, test or certify any work, and does not show compliance with any code or specification.'];
    for (const n of notes) { let cur = ''; for (const w of n.split(' ')) { const t = cur ? `${cur} ${w}` : w; if (font.widthOfTextAtSize(t, 8) > CW && cur) { page.drawText(cur, { x: M, y, size: 8, font, color: GREY }); y -= 11; cur = w; } else cur = t; }
      page.drawText(cur, { x: M, y, size: 8, font, color: GREY }); y -= 17; }
  }
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
