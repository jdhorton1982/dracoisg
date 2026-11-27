// Burns markups into a PDF with pdf-lib: for "save as new revision",
// download and print. Works for PDFs and for images (placed on a page).
import { PDFDocument, StandardFonts, rgb, LineCapStyle, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Markup, MarkupData } from './docs';
import { dashArray, labelAt, labelOf, norm, shape } from './markupGeom';

type FontKit = (d: Partial<MarkupData>) => PDFFont;
const FONT_NAME: Record<string, StandardFonts[]> = {
  // [regular, bold, italic, bold italic]
  Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
async function fontKit(pdf: PDFDocument, markups: Markup[]): Promise<FontKit> {
  const cache = new Map<StandardFonts, PDFFont>();
  const pick = (d: Partial<MarkupData>) => FONT_NAME[d.font ?? 'Helvetica'][(d.bold ? 1 : 0) + (d.italic ? 2 : 0)];
  const need = new Set<StandardFonts>([StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique]);
  for (const m of markups) need.add(pick(m.data));
  for (const n of need) cache.set(n, await pdf.embedFont(n));
  return (d) => cache.get(pick(d))!;
}

const hex = (c: string | null) => {
  const h = (c ?? '#e5251f').replace('#', '');
  return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
};
// Standard PDF fonts only cover WinAnsi; replace anything else so drawing never throws.
const safe = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/²/g, '2').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

async function toPng(bytes: ArrayBuffer, mime: string) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
  return { png: await blob.arrayBuffer(), w: bmp.width, h: bmp.height };
}

export async function flatten(src: ArrayBuffer, mime: string, markups: Markup[], footer?: string): Promise<Uint8Array<ArrayBuffer>> {
  let pdf: PDFDocument;
  if (mime === 'application/pdf') pdf = await PDFDocument.load(src, { ignoreEncryption: true });
  else {
    pdf = await PDFDocument.create();
    let img;
    if (/jpe?g/.test(mime)) img = await pdf.embedJpg(src);
    else if (/png/.test(mime)) img = await pdf.embedPng(src);
    else { const p = await toPng(src, mime); img = await pdf.embedPng(p.png); }
    const page = pdf.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  const fk = await fontKit(pdf, markups);
  const font = fk({}), bold = fk({ bold: true }), italic = fk({ italic: true });
  const pages = pdf.getPages();
  // Draw in stacking order (bring to front / send to back), oldest first within a level.
  const ordered = [...markups].sort((a, b) => (a.data.z ?? 0) - (b.data.z ?? 0) || a.created_at.localeCompare(b.created_at));
  for (const m of ordered) {
    const page = pages[m.page - 1]; if (!page) continue;
    draw(page, m, fk, font, bold, italic);
  }
  if (footer) for (const page of pages) page.drawText(safe(footer), { x: 18, y: 8, size: 7, font, color: rgb(0.4, 0.4, 0.4) });
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

function draw(page: PDFPage, m: Markup, fk: FontKit, font: PDFFont, bold: PDFFont, italic: PDFFont) {
  const H = page.getHeight(), color = hex(m.color), s = shape(m), d = m.data;
  const at = { x: 0, y: H };
  if (s.fill) page.drawSvgPath(s.fill, { ...at, color: s.fillColor ? hex(s.fillColor) : color, opacity: s.fillOpacity ?? 1, borderWidth: 0 });
  // Symbols and dimensions keep solid lines so the piping symbol reads correctly.
  const dash = m.kind === 'symbol' || m.kind === 'weld' ? undefined : dashArray(d);
  if (s.stroke) page.drawSvgPath(s.stroke, { ...at, borderColor: color, borderWidth: s.width,
    borderOpacity: m.kind === 'highlight' ? 0.35 : 1, borderLineCap: LineCapStyle.Round, borderDashArray: dash?.map((v) => v * Math.max(1, s.width / 2)) });
  const label = labelOf(m), pos = labelAt(m);
  if (!pos) return;
  const [x, y] = pos;
  if ((m.kind === 'textbox' || m.kind === 'shape') && label && d.w != null) {
    const f = fk(d), sz = d.size ?? 12, box = norm(d), lines = safe(label).split('\n').flatMap((l) => wrap(l, Math.max(20, box.w - 12), f, sz));
    const total = lines.length * (sz + 2), top = m.kind === 'shape' ? box.y + Math.max(4, (box.h - total) / 2) : box.y + 6;
    lines.forEach((ln, i) => {
      const tw = f.widthOfTextAtSize(ln, sz), lx = m.kind === 'shape' ? box.x + (box.w - tw) / 2 : box.x + 6;
      page.drawText(ln, { x: lx, y: H - top - (i + 1) * (sz + 2) + 2, size: sz, font: f, color });
    });
    return;
  }
  if (m.kind === 'weld' && label) { page.drawText(safe(label), { x, y: H - y - 11, size: d.size ?? 9, font: bold, color }); return; }
  if (m.kind === 'stamp') {
    const t = safe(label ?? ''), sz = 14, tw = bold.widthOfTextAtSize(t, sz), sub = safe(`${m.data.by ?? ''} ${m.data.date ?? ''}`.trim());
    const w = Math.max(tw, font.widthOfTextAtSize(sub, 8)) + 20;
    page.drawRectangle({ x, y: H - y - 44, width: w, height: 44, borderColor: color, borderWidth: 2.5, opacity: 0, borderOpacity: 1 });
    page.drawText(t, { x: x + 10, y: H - y - 22, size: sz, font: bold, color });
    if (sub) page.drawText(sub, { x: x + 10, y: H - y - 36, size: 8, font, color });
    return;
  }
  if (m.kind === 'note') {
    page.drawRectangle({ x, y: H - y - 14, width: 14, height: 14, color, opacity: 0.85 });
    if (m.comment) wrap(safe(m.comment), 200, font, 8).forEach((ln, i) =>
      page.drawText(ln, { x: x + 18, y: H - y - 10 - i * 10, size: 8, font, color: rgb(0.15, 0.15, 0.15) }));
    return;
  }
  if (!label) return;
  const meas = m.kind.startsWith('measure') || m.kind === 'dimension';
  const sz = d.size ?? (meas ? 10 : 12);
  const f = d.font || d.bold || d.italic ? fk(d) : m.kind === 'signature' ? italic : meas ? bold : font;
  const lines = safe(label).split('\n').flatMap((l) => wrap(l, 320, f, sz));
  if (m.kind === 'callout' || meas || m.kind === 'pipe') {
    const w = Math.max(...lines.map((l) => f.widthOfTextAtSize(l, sz))) + 8;
    page.drawRectangle({ x: x - 2, y: H - y - lines.length * (sz + 2) - 4, width: w, height: lines.length * (sz + 2) + 6,
      color: rgb(1, 1, 1), opacity: 0.85, borderColor: color, borderWidth: m.kind === 'callout' ? 1 : 0 });
  }
  lines.forEach((ln, i) => page.drawText(ln, { x: x + 2, y: H - y - (i + 1) * (sz + 2) + 2, size: sz, font: f, color }));
  if (m.kind === 'signature' && m.data.date) page.drawText(safe(m.data.date), { x: x + 2, y: H - y - sz - 14, size: 8, font, color });
}

function wrap(text: string, max: number, font: PDFFont, size: number) {
  const out: string[] = []; let cur = '';
  for (const w of text.split(' ')) {
    const t = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(t, size) > max && cur) { out.push(cur); cur = w; } else cur = t;
  }
  out.push(cur); return out;
}

/** Opens the flattened PDF in a hidden frame and prints it. */
export function printPdf(bytes: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  fr.src = url; document.body.appendChild(fr);
  fr.onload = () => { try { fr.contentWindow?.focus(); fr.contentWindow?.print(); } catch { window.open(url, '_blank'); } };
  setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 120_000);
}
