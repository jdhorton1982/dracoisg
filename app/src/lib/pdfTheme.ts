// Draco's look on paper: the app's fonts (Sora headings, Figtree text), its navy
// header band, indigo accents, card panels and table style, for every PDF Draco
// prints (proposals first). Fonts are embedded, so the PDF looks the same on any
// computer.
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { DocPalette } from './docColors';
import figtree400 from '@fontsource/figtree/files/figtree-latin-400-normal.woff?url';
import figtree600 from '@fontsource/figtree/files/figtree-latin-600-normal.woff?url';
import figtree700 from '@fontsource/figtree/files/figtree-latin-700-normal.woff?url';
import sora600 from '@fontsource/sora/files/sora-latin-600-normal.woff?url';
import sora700 from '@fontsource/sora/files/sora-latin-700-normal.woff?url';

const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
export const C = {
  navyTop: hex('#1d3a8a'), navyBottom: hex('#121d3d'), navy: hex('#16264f'), primary: hex('#3b4fd0'), violet: hex('#7c5cf0'),
  ink: hex('#101828'), text: hex('#344054'), muted: hex('#5d6679'), faint: hex('#98a2b3'), onDark: hex('#d6dcf0'), onDarkLabel: hex('#93a0c4'),
  line: hex('#e4e7f2'), lineStrong: hex('#c9cee4'), panel: hex('#f5f6fd'), panelEdge: hex('#e2e5f7'), headRow: hex('#eef0fb'), white: rgb(1, 1, 1),
  good: hex('#12805c'), bad: hex('#c4320a'),
};
/** The company's document colours (lib/docColors) over Draco's defaults. */
export function themed(pal: DocPalette | null | undefined): typeof C {
  if (!pal) return C;
  return { ...C, navyTop: hex(pal.headerTop), navyBottom: hex(pal.headerBottom), navy: hex(pal.headerTop), primary: hex(pal.accent),
    panel: hex(pal.panel), panelEdge: hex(pal.panelEdge), headRow: hex(pal.headRow) };
}
export interface Fonts { body: PDFFont; semi: PDFFont; bold: PDFFont; head: PDFFont; headBold: PDFFont }

const cache = new Map<string, ArrayBuffer>();
async function bytes(url: string) { let b = cache.get(url); if (!b) { b = await (await fetch(url)).arrayBuffer(); cache.set(url, b); } return b; }

export async function dracoFonts(pdf: PDFDocument): Promise<Fonts> {
  pdf.registerFontkit(fontkit);
  const [a, b, c, d, e] = await Promise.all([figtree400, figtree600, figtree700, sora600, sora700].map(bytes));
  const emb = (x: ArrayBuffer) => pdf.embedFont(x, { subset: true });
  return { body: await emb(a), semi: await emb(b), bold: await emb(c), head: await emb(d), headBold: await emb(e) };
}

/** The fonts carry Latin and general punctuation; anything else (emoji, other scripts) becomes '?'. */
export const clean = (s: string) => String(s ?? '').replace(/[^\u0009\u000A -~ -ɏ -⁯€™←-↓−]/g, '?');

export function roundRect(page: PDFPage, x: number, y: number, w: number, h: number, r: number, o: { fill?: RGB; stroke?: RGB; width?: number }) {
  // y is the bottom edge (pdf-lib coordinates). drawSvgPath measures down from the given origin.
  const p = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(p, { x, y: y + h, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? (o.width ?? 0.8) : 0 });
}

/** The app's navy gradient, as thin bands. */
export function gradientBand(page: PDFPage, x: number, y: number, w: number, h: number, top = C.navyTop, bottom = C.navyBottom, steps = 28) {
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const col = rgb(top.red + (bottom.red - top.red) * t, top.green + (bottom.green - top.green) * t, top.blue + (bottom.blue - top.blue) * t);
    page.drawRectangle({ x, y: y + h - (h / steps) * (i + 1), width: w, height: h / steps + 0.5, color: col });
  }
}

export function wrap(t: string, f: PDFFont, size: number, max: number) {
  const out: string[] = [];
  for (const para of clean(t).split('\n')) {
    let cur = '';
    for (const w of para.split(' ')) { const tt = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(tt, size) > max && cur) { out.push(cur); cur = w; } else cur = tt; }
    out.push(cur);
  }
  return out;
}

/** Small uppercase label, like the app's eyebrow text. */
export function eyebrow(page: PDFPage, text: string, x: number, y: number, f: Fonts, color = C.muted, size = 7.2) {
  const s = clean(text).toUpperCase(); let cx = x;
  for (const ch of s) { page.drawText(ch, { x: cx, y, size, font: f.semi, color }); cx += f.semi.widthOfTextAtSize(ch, size) + 0.7; }
}

/** Company logo on a white chip (logos are made for light backgrounds). */
export function logoChip(page: PDFPage, logo: PDFImage, x: number, yTop: number, maxW = 120, maxH = 34) {
  const s = Math.min(maxW / logo.width, maxH / logo.height), w = logo.width * s, h = logo.height * s;
  roundRect(page, x, yTop - h - 12, w + 16, h + 12, 6, { fill: C.white });
  page.drawImage(logo, { x: x + 8, y: yTop - h - 6, width: w, height: h });
  return w + 16;
}

export async function embedLogo(pdf: PDFDocument, logo: ArrayBuffer | null, mime: string | null) {
  if (!logo) return null;
  try { return mime?.includes('png') ? await pdf.embedPng(logo) : await pdf.embedJpg(logo); } catch { return null; }
}

/** Footer on every page: thin rule, document name, "Prepared in Draco", page x of y. */
export function footers(pdf: PDFDocument, f: Fonts, left: string, M: number) {
  const pages = pdf.getPages();
  pages.forEach((pg, i) => {
    const W = pg.getWidth();
    pg.drawLine({ start: { x: M, y: 40 }, end: { x: W - M, y: 40 }, thickness: 0.6, color: C.line });
    pg.drawText(clean(left), { x: M, y: 28, size: 7.5, font: f.body, color: C.muted });
    const r = `Prepared in Draco  ·  Page ${i + 1} of ${pages.length}`;
    pg.drawText(r, { x: W - M - f.body.widthOfTextAtSize(r, 7.5), y: 28, size: 7.5, font: f.body, color: C.faint });
  });
}
