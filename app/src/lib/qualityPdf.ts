// Printed quality documents, in the same plain look as the form sheets: title block over a
// heavy rule, an identity box, black text, a footer carrying document number and revision.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { POINT_KEY, type QSection } from './qualityTemplates';

const INK = rgb(0.07, 0.07, 0.07), GREY = rgb(0.33, 0.33, 0.33), LINE = rgb(0.72, 0.72, 0.72), BAR = rgb(0.95, 0.95, 0.95);
const safe = (s: string) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[•·]/g, '-')
  .replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/\t/g, ' ').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of safe(text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= width || !line) line = t; else { out.push(line); line = word; }
      while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {   // one very long word
        let k = line.length - 1; while (k > 1 && font.widthOfTextAtSize(line.slice(0, k), size) > width) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}
const spaced = (p: PDFPage, t: string, x: number, y: number, size: number, font: PDFFont, color = GREY, gap = 0.7) => {
  let cx = x; for (const ch of safe(t).toUpperCase()) { p.drawText(ch, { x: cx, y, size, font, color }); cx += font.widthOfTextAtSize(ch, size) + gap; }
};

interface Head { title: string; sub: string; org: string; right: string; foot: string }
function frame(pdf: PDFDocument, size: [number, number], M: number, h: Head, fonts: { font: PDFFont; bold: PDFFont }, first: boolean) {
  const p = pdf.addPage(size), W = size[0], H = size[1];
  const ts = first ? 17 : 11;
  p.drawText(safe(h.title).toUpperCase().slice(0, 70), { x: M, y: H - M - ts + 3, size: ts, font: fonts.bold, color: INK });
  if (first && h.sub) p.drawText(safe(h.sub).slice(0, 190), { x: M, y: H - M - ts - 10, size: 8.5, font: fonts.font, color: GREY });
  const org = safe(h.org).toUpperCase(); let ow = 0; for (const ch of org) ow += fonts.bold.widthOfTextAtSize(ch, 9) + 1.4;
  spaced(p, org, W - M - ow, H - M - 7, 9, fonts.bold, INK, 1.4);
  p.drawText(safe(h.right), { x: W - M - fonts.font.widthOfTextAtSize(safe(h.right), 7.5), y: H - M - 19, size: 7.5, font: fonts.font, color: GREY });
  const y = H - M - (first ? 34 : 26);
  p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.6, color: INK });
  return { p, y: y - 12 };
}
function footers(pdf: PDFDocument, M: number, foot: string, font: PDFFont, right: string) {
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const W = p.getWidth();
    p.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: LINE });
    p.drawText(safe(`${foot}  |  Page ${i + 1} of ${pages.length}`), { x: M, y: 23, size: 7, font, color: GREY });
    p.drawText(safe(right), { x: W - M - font.widthOfTextAtSize(safe(right), 7), y: 23, size: 7, font, color: GREY });
  });
}
function idBox(p: PDFPage, M: number, y: number, W: number, cells: [string, string, number][], f: { font: PDFFont; bold: PDFFont }) {
  const bh = 30, CW = W - 2 * M; p.drawRectangle({ x: M, y: y - bh, width: CW, height: bh, borderColor: INK, borderWidth: 0.8 });
  let cx = M;
  for (const [lab, val, frac] of cells) {
    const cw = CW * frac; if (cx > M) p.drawLine({ start: { x: cx, y }, end: { x: cx, y: y - bh }, thickness: 0.5, color: LINE });
    spaced(p, lab, cx + 6, y - 10, 6.2, f.font);
    let v = safe(val); while (v.length > 1 && f.bold.widthOfTextAtSize(v, 9.5) > cw - 12) v = v.slice(0, -1);
    p.drawText(v, { x: cx + 6, y: y - 23, size: 9.5, font: f.bold, color: INK }); cx += cw;
  }
  return y - bh - 14;
}

export interface QDocPdf { kind: 'Quality Manual' | 'Project Quality Plan'; title: string; docNo: string; revision: number; status: 'draft' | 'issued';
  issuedAt: string | null; orgName: string; projectLabel?: string | null; sections: QSection[] }

/** The quality manual or a project quality plan. A draft says so on every page. */
export async function qualityDocPdf(o: QDocPdf): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create(); const f = { font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  pdf.setTitle(`${o.title} Rev ${o.revision}`); pdf.setAuthor(o.orgName); pdf.setCreator('Draco'); pdf.setProducer('Draco Industrial Software');
  const size: [number, number] = [612, 792], M = 44, W = 612, CW = W - 2 * M, FOOT = 50;
  const head: Head = { title: o.title, sub: o.kind + (o.projectLabel ? `  -  ${o.projectLabel}` : ''), org: o.orgName || 'Draco', right: 'Document Control', foot: '' };
  let { p, y } = frame(pdf, size, M, head, f, true);
  const next = () => { ({ p, y } = frame(pdf, size, M, head, f, false)); };
  const need = (h: number) => { if (y - h < FOOT) next(); };
  const draft = o.status !== 'issued';
  y = idBox(p, M, y, W, [['Document no.', o.docNo, 0.26], ['Revision', String(o.revision), 0.14],
    ['Status', draft ? 'DRAFT - not issued' : 'Issued', 0.3], ['Issued', o.issuedAt && !draft ? o.issuedAt.slice(0, 10) : '', 0.3]], f);

  // contents
  spaced(p, 'Contents', M, y - 2, 7, f.bold, INK); y -= 14;
  for (const s of o.sections) { need(12);
    p.drawText(safe(s.clause).slice(0, 10), { x: M, y, size: 9, font: f.bold, color: INK });
    p.drawText(safe(s.title).slice(0, 95), { x: M + 38, y, size: 9, font: f.font, color: INK }); y -= 12; }
  y -= 10;

  for (const s of o.sections) {
    const lines = wrap(s.body, f.font, 9.5, CW - 16);
    need(22 + Math.min(lines.length, 3) * 13 + 8);
    p.drawRectangle({ x: M, y: y - 16, width: CW, height: 16, color: BAR, borderColor: INK, borderWidth: 0.8 });
    spaced(p, `${s.clause}   ${s.title}`.slice(0, 90), M + 7, y - 11.5, 7.6, f.bold, INK, 0.9); y -= 28;
    for (const ln of lines) { need(13); p.drawText(ln, { x: M + 8, y, size: 9.5, font: f.font, color: INK }); y -= ln ? 13 : 7; }
    y -= 12;
  }
  footers(pdf, M, `${o.docNo}  |  Rev ${o.revision}${draft ? '  |  DRAFT' : ''}`, f.font, draft ? 'Draft - not for use' : 'Uncontrolled when printed. The current revision is the one in Draco.');
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

export interface ItpPdfLine { activity: string; reference: string; acceptance: string; frequency: string; form_name: string | null;
  contractor_point: string; client_point: string; third_point: string; required_count: number; done?: number }
export interface ItpPdf { number: string; title: string; revision: number; status: 'draft' | 'approved'; approvedAt: string | null; approvedBy?: string;
  orgName: string; projectLabel: string; lines: ItpPdfLine[]; withProgress?: boolean }

/** An inspection and test plan, landscape, with the sign-off strip at the foot. */
export async function itpPdf(o: ItpPdf): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create(); const f = { font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  pdf.setTitle(`${o.number} ${o.title} Rev ${o.revision}`); pdf.setAuthor(o.orgName); pdf.setCreator('Draco'); pdf.setProducer('Draco Industrial Software');
  const size: [number, number] = [792, 612], M = 36, W = 792, CW = W - 2 * M, FOOT = 46;
  const head: Head = { title: `Inspection and Test Plan - ${o.title}`, sub: POINT_KEY, org: o.orgName || 'Draco', right: 'Document Control', foot: '' };
  const cols: [string, number][] = [['No.', 0.035], ['Activity / inspection', 0.185], ['Reference', 0.14], ['Acceptance criteria', 0.235], ['Frequency', 0.1], ['Record (form)', 0.13],
    ['Contr.', 0.045], ['Client', 0.045], ['3rd', 0.04], [o.withProgress ? 'Done' : 'Qty', 0.045]];
  const xs: number[] = []; { let cx = M; for (const [, fr] of cols) { xs.push(cx); cx += CW * fr; } }
  const tableHead = (p: PDFPage, y: number) => {
    p.drawRectangle({ x: M, y: y - 18, width: CW, height: 18, color: BAR, borderColor: INK, borderWidth: 0.8 });
    cols.forEach(([t], i) => { if (i) p.drawLine({ start: { x: xs[i]!, y }, end: { x: xs[i]!, y: y - 18 }, thickness: 0.5, color: INK }); spaced(p, t, xs[i]! + 4, y - 12, 6.2, f.bold, INK, 0.5); });
    return y - 18;
  };
  let { p, y } = frame(pdf, size, M, head, f, true);
  const draft = o.status !== 'approved';
  y = idBox(p, M, y, W, [['Project', o.projectLabel, 0.4], ['ITP no.', o.number, 0.16], ['Revision', String(o.revision), 0.1],
    ['Status', draft ? 'DRAFT - not approved' : 'Approved', 0.18], ['Approved', !draft && o.approvedAt ? o.approvedAt.slice(0, 10) : '', 0.16]], f);
  y = tableHead(p, y);
  o.lines.forEach((ln, idx) => {
    const cells = [String(idx + 1), ln.activity, ln.reference, ln.acceptance, ln.frequency, ln.form_name ?? '', ln.contractor_point, ln.client_point, ln.third_point,
      !ln.form_name ? '-' : o.withProgress ? `${ln.done ?? 0} / ${ln.required_count}` : String(ln.required_count)];
    const wrapped = cells.map((c, i) => wrap(c, i >= 6 && i <= 8 ? f.bold : f.font, 8, CW * cols[i]![1] - 8));
    const h = Math.max(...wrapped.map((w) => w.length)) * 10 + 8;
    if (y - h < FOOT + 4) { ({ p, y } = frame(pdf, size, M, head, f, false)); y = tableHead(p, y); }
    p.drawRectangle({ x: M, y: y - h, width: CW, height: h, borderColor: INK, borderWidth: 0.6 });
    wrapped.forEach((w, i) => { if (i) p.drawLine({ start: { x: xs[i]!, y }, end: { x: xs[i]!, y: y - h }, thickness: 0.4, color: LINE });
      const mid = i >= 6 && i <= 8;
      w.forEach((t, k) => p.drawText(t, { x: xs[i]! + (mid ? (CW * cols[i]![1] - f.bold.widthOfTextAtSize(t, 8)) / 2 : 4), y: y - 11 - k * 10, size: 8, font: mid ? f.bold : f.font, color: INK })); });
    y -= h;
  });
  // sign-off strip
  if (y - 70 < FOOT) ({ p, y } = frame(pdf, size, M, head, f, false));
  const sy = Math.min(y - 44, FOOT + 70), sw = (CW - 36) / 3;
  ['Prepared by (contractor QC)', 'Approved by (contractor)', 'Accepted by (client)'].forEach((t, i) => {
    const x = M + i * (sw + 18);
    p.drawLine({ start: { x, y: sy }, end: { x: x + sw, y: sy }, thickness: 1.2, color: INK });
    if (i === 1 && !draft && o.approvedBy) p.drawText(safe(o.approvedBy), { x: x + 2, y: sy + 4, size: 11, font: f.font, color: INK });
    spaced(p, t, x, sy - 10, 6.2, f.font); spaced(p, 'Name / signature / date', x, sy - 19, 5.6, f.font);
  });
  footers(pdf, M, `${o.number}  |  Rev ${o.revision}${draft ? '  |  DRAFT' : ''}`, f.font, safe(o.projectLabel));
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
