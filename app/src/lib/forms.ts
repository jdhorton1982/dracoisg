// Form engine: load forms, check entries against acceptance criteria, and
// build the signed PDF that goes into the document register.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { supabase } from './supabase';
import type { FormDef, FormField } from './formLibrary';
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
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/₂/g, '2').replace(/²/g, '2').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
const GREEN = rgb(0.06, 0.5, 0.25), RED = rgb(0.8, 0.12, 0.1), GREY = rgb(0.35, 0.35, 0.35), LINE = rgb(0.8, 0.8, 0.8);

export async function formPdf(o: { rec: FormRecord; orgName: string; projectLabel: string | null; logo?: ArrayBuffer | null; logoMime?: string | null;
  names: Map<string, string> }): Promise<Uint8Array<ArrayBuffer>> {
  const { rec } = o;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${rec.template_name} ${rec.number}`); pdf.setProducer('Draco Industrial Software'); pdf.setCreator('Draco form engine');
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  if (o.logo) try { logo = o.logoMime?.includes('png') ? await pdf.embedPng(o.logo) : await pdf.embedJpg(o.logo); } catch { logo = null; }
  const W = 612, H = 792, M = 40, CW = W - 2 * M;
  let page: PDFPage = pdf.addPage([W, H]); let y = H - M; let pageNo = 1;
  const ev = evaluate(rec.schema.fields, rec.data);

  const header = () => {
    let x = M;
    if (logo) { const s = Math.min(120 / logo.width, 40 / logo.height); page.drawImage(logo, { x, y: y - logo.height * s, width: logo.width * s, height: logo.height * s }); x += logo.width * s + 12; }
    page.drawText(safe(o.orgName), { x, y: y - 12, size: 11, font: bold });
    page.drawText(safe(rec.template_name), { x, y: y - 28, size: 14, font: bold });
    const rt = `No. ${rec.number}`; page.drawText(safe(rt), { x: W - M - bold.widthOfTextAtSize(rt, 12), y: y - 12, size: 12, font: bold });
    const dt = safe(`Date ${rec.record_date}`); page.drawText(dt, { x: W - M - font.widthOfTextAtSize(dt, 9), y: y - 26, size: 9, font });
    y -= 46;
    if (o.projectLabel) { page.drawText(safe(`Project: ${o.projectLabel}`), { x: M, y, size: 9, font, color: GREY }); y -= 12; }
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2 }); y -= 14;
  };
  const footer = () => page.drawText(safe(`${rec.template_name} ${rec.number} - form v${rec.template_version} - ${rec.status === 'locked' ? 'signed and locked' : 'generated'} in Draco ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC - page ${pageNo}`),
    { x: M, y: 22, size: 7, font, color: GREY });
  const need = (h: number) => { if (y - h < 48) { footer(); page = pdf.addPage([W, H]); pageNo++; y = H - M; header(); } };
  const wrap = (t: string, f: PDFFont, size: number, max: number) => {
    const out: string[] = [];
    for (const para of safe(t).split('\n')) { let cur = ''; for (const w of para.split(' ')) { const tt = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(tt, size) > max && cur) { out.push(cur); cur = w; } else cur = tt; } out.push(cur); }
    return out;
  };
  header();

  // Result banner
  if (ev.result !== 'n/a') {
    need(30);
    const c = ev.result === 'pass' ? GREEN : RED;
    page.drawRectangle({ x: M, y: y - 20, width: CW, height: 22, color: c, opacity: 0.1, borderColor: c, borderWidth: 1 });
    page.drawText(ev.result === 'pass' ? 'RESULT: PASS' : `RESULT: FAIL - ${ev.fails.length} item(s) outside acceptance`, { x: M + 8, y: y - 14, size: 10, font: bold, color: c });
    y -= 30;
  }

  const fields = rec.schema.fields.filter((f) => f.on_pdf !== false);
  let half: FormField | null = null;
  const valueText = (f: FormField): { text: string; color?: ReturnType<typeof rgb> } => {
    const v = rec.data[f.id];
    if (v == null || v === '') return { text: '—' };
    if (f.type === 'passfail') return { text: v === 'pass' ? 'PASS' : v === 'fail' ? 'FAIL' : 'N/A', color: v === 'pass' ? GREEN : v === 'fail' ? RED : GREY };
    if (f.type === 'yesno') return { text: v === 'yes' ? 'Yes' : 'No' };
    if (f.type === 'checkbox') return { text: v ? '[X]' : '[ ]' };
    if (f.type === 'number') {
      const n = Number(v), bad = (f.min != null && n < f.min) || (f.max != null && n > f.max);
      const lim = f.min != null || f.max != null ? `  (limit ${f.min ?? '—'} to ${f.max ?? '—'})` : '';
      return { text: `${v}${f.unit ? ' ' + f.unit : ''}${lim}`, color: bad ? RED : undefined };
    }
    return { text: String(v) };
  };
  const row = (f: FormField, x: number, w: number) => {
    const { text, color } = valueText(f);
    const lines = wrap(text, font, 9.5, w - 4);
    page.drawText(safe(f.label), { x, y, size: 7.5, font, color: GREY });
    lines.forEach((ln, i) => page.drawText(ln, { x, y: y - 11 - i * 11, size: 9.5, font: color ? bold : font, color: color ?? rgb(0, 0, 0) }));
    return 14 + lines.length * 11;
  };
  for (const f of fields) {
    if (f.type === 'signature' || f.type === 'hold_point' || f.type === 'photo') continue;
    if (f.type === 'section') { half = null; need(26); y -= 6; page.drawText(safe(f.label.toUpperCase()), { x: M, y, size: 9, font: bold }); y -= 4; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE }); y -= 12; continue; }
    if (f.type === 'table' || f.type === 'people') {
      half = null;
      const cols = f.type === 'people' ? ['Name', 'Company / craft'] : (f.columns ?? ['Item']);
      const rows = ((rec.data[f.id] as string[][] | undefined) ?? []).filter((r) => r.some((c) => c));
      need(30); page.drawText(safe(f.label), { x: M, y, size: 7.5, font, color: GREY }); y -= 12;
      const cw = CW / cols.length;
      page.drawRectangle({ x: M, y: y - 4, width: CW, height: 14, color: rgb(0.94, 0.94, 0.94) });
      cols.forEach((c, i) => page.drawText(safe(c), { x: M + i * cw + 3, y, size: 8, font: bold })); y -= 14;
      for (const r of rows.length ? rows : [cols.map(() => '—')]) {
        const cells = cols.map((_, i) => wrap(String(r[i] ?? ''), font, 8.5, cw - 6));
        const h = Math.max(...cells.map((c) => c.length)) * 10 + 4; need(h);
        cells.forEach((c, i) => c.forEach((ln, j) => page.drawText(ln, { x: M + i * cw + 3, y: y - j * 10, size: 8.5, font })));
        y -= h; page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.4, color: LINE });
      }
      y -= 8; continue;
    }
    if (f.width === 'half') {
      if (!half) { half = f; continue; }
      need(40); const h1 = row(half, M, CW / 2 - 8), h2 = row(f, M + CW / 2, CW / 2); y -= Math.max(h1, h2); half = null; continue;
    }
    if (half) { need(40); y -= row(half, M, CW / 2 - 8); half = null; }
    need(40); y -= row(f, M, CW);
  }
  if (half) { need(40); y -= row(half, M, CW / 2 - 8); }

  // Photos: stored photos two to a row with captions; an older single photo kept inside the form prints full width
  for (const f of fields.filter((x) => x.type === 'photo')) {
    const val = rec.data[f.id];
    if (typeof val === 'string') {
      const m = val.match(/^data:image\/(png|jpe?g);base64,(.*)$/); if (!m) continue;
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      const img = m[1] === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
      const s = Math.min(CW / img.width, 260 / img.height); need(img.height * s + 20);
      page.drawText(safe(f.label), { x: M, y, size: 7.5, font, color: GREY }); y -= 6;
      page.drawImage(img, { x: M, y: y - img.height * s, width: img.width * s, height: img.height * s }); y -= img.height * s + 12;
      continue;
    }
    const photos = asPhotos(val); if (!photos.length) continue;
    need(30); page.drawText(safe(`${f.label} (${photos.length})`), { x: M, y, size: 7.5, font, color: GREY }); y -= 10;
    const cw = (CW - 12) / 2; let col = 0, rowH = 0;
    for (const ph of photos) {
      const b = await photoBytes(ph.path); if (!b) continue;
      let img: PDFImage; try { img = await pdf.embedJpg(b); } catch { try { img = await pdf.embedPng(b); } catch { continue; } }
      const s = Math.min(cw / img.width, 200 / img.height), iw = img.width * s, ih = img.height * s;
      const cap = wrap(ph.caption || ph.name, font, 8, cw).slice(0, 2);
      const cell = ih + 8 + cap.length * 10 + 12;
      if (col === 0) need(cell);
      const cx = M + col * (cw + 12);
      page.drawImage(img, { x: cx + (cw - iw) / 2, y: y - ih, width: iw, height: ih });
      let ty = y - ih - 10; for (const ln of cap) { page.drawText(ln, { x: cx, y: ty, size: 8, font: bold }); ty -= 10; }
      if (ph.taken_at) page.drawText(safe(new Date(ph.taken_at).toLocaleString()), { x: cx, y: ty, size: 7, font, color: GREY });
      rowH = Math.max(rowH, cell);
      if (col === 1) { y -= rowH; rowH = 0; col = 0; } else col = 1;
    }
    if (col === 1) y -= rowH;
    y -= 6;
  }

  // Failures list
  if (ev.fails.length) {
    need(20 + ev.fails.length * 11); page.drawText('Items outside acceptance', { x: M, y, size: 9, font: bold, color: RED }); y -= 12;
    for (const t of ev.fails) for (const ln of wrap(`- ${t}`, font, 8.5, CW)) { need(11); page.drawText(ln, { x: M, y, size: 8.5, font, color: RED }); y -= 11; }
    y -= 6;
  }

  // Signatures
  const sigFields = fields.filter((f) => f.type === 'signature' || f.type === 'hold_point');
  if (sigFields.length) {
    need(30); y -= 4; page.drawText('SIGN-OFF', { x: M, y, size: 9, font: bold }); y -= 4; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE }); y -= 14;
    for (const f of sigFields) {
      need(34);
      const s = rec.signatures.find((x) => x.field === f.id);
      page.drawText(safe(`${f.label}${f.type === 'hold_point' ? ' (hold point)' : ''}`), { x: M, y, size: 7.5, font, color: GREY });
      if (s) {
        page.drawText(safe(s.name), { x: M, y: y - 13, size: 12, font: await pdf.embedFont(StandardFonts.HelveticaOblique) });
        page.drawText(safe(`Signed electronically ${s.at.slice(0, 16).replace('T', ' ')} UTC${s.role ? ' - ' + s.role : ''}${s.aal === 'aal2' ? ' - MFA verified' : ''}${o.names.get(s.user_id) ? ' - account: ' + o.names.get(s.user_id) : ''}`),
          { x: M + 200, y: y - 12, size: 7.5, font, color: GREY });
      } else page.drawText('Not signed', { x: M, y: y - 13, size: 9, font, color: GREY });
      y -= 18; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE }); y -= 12;
    }
  }
  footer();
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
