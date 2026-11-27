// Burns markups into a PDF with pdf-lib: for "save as new revision",
// download and print. Works for PDFs and for images (placed on a page).
import { PDFDocument, StandardFonts, rgb, LineCapStyle, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Markup } from './docs';
import { labelAt, labelOf, shape } from './markupGeom';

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
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const pages = pdf.getPages();
  for (const m of markups) {
    const page = pages[m.page - 1]; if (!page) continue;
    draw(page, m, font, bold, italic);
  }
  if (footer) for (const page of pages) page.drawText(safe(footer), { x: 18, y: 8, size: 7, font, color: rgb(0.4, 0.4, 0.4) });
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

function draw(page: PDFPage, m: Markup, font: PDFFont, bold: PDFFont, italic: PDFFont) {
  const H = page.getHeight(), color = hex(m.color), s = shape(m);
  const at = { x: 0, y: H };
  if (s.fill) page.drawSvgPath(s.fill, { ...at, color, opacity: s.fillOpacity ?? 1, borderWidth: 0 });
  if (s.stroke) page.drawSvgPath(s.stroke, { ...at, borderColor: color, borderWidth: s.width,
    borderOpacity: m.kind === 'highlight' ? 0.35 : 1, borderLineCap: LineCapStyle.Round });
  const label = labelOf(m), pos = labelAt(m);
  if (!pos) return;
  const [x, y] = pos;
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
  const sz = m.data.size ?? (m.kind.startsWith('measure') ? 10 : 12);
  const f = m.kind === 'signature' ? italic : m.kind.startsWith('measure') ? bold : font;
  const lines = safe(label).split('\n').flatMap((l) => wrap(l, 320, f, sz));
  if (m.kind === 'callout' || m.kind === 'measure_length' || m.kind === 'measure_area') {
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
