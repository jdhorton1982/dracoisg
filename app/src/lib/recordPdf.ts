// PDFs from what is logged in Draco: one QC record as a report (every field,
// its photos with captions, its attached files after it), or a whole log (the
// tab's table, then each record's photos). Draco's look: fonts, navy band,
// company logo and colours.

import { PDFDocument, type PDFImage, type PDFPage } from 'pdf-lib';
import { supabase } from './supabase';
import { display, formGroups, formCols, recordTitle, tableCols, type QcFile, type QcRecord, type QcTab } from './qc';
import { asPhotos, photoBytes, type Photo } from './photos';
import type { Review, RollItem } from './rollup';
import { loadLetterhead } from './proposal';
import { clean, dracoFonts, embedLogo, eyebrow, gradientBand, logoChip, roundRect, themed, wrap, type Fonts } from './pdfTheme';

const W = 612, H = 792, M = 46;
type Theme = ReturnType<typeof themed>;
export interface Ctx { pdf: PDFDocument; f: Fonts; C: Theme; logo: PDFImage | null; org: string; foot: string; ours: Set<PDFPage> }

export async function startPdf(orgId: string, title: string, foot: string): Promise<Ctx> {
  const lh = await loadLetterhead(orgId);
  const pdf = await PDFDocument.create();
  pdf.setTitle(title); pdf.setAuthor(lh.orgName); pdf.setCreator('Draco'); pdf.setProducer('Draco');
  return { pdf, f: await dracoFonts(pdf), C: themed(lh.colors), logo: await embedLogo(pdf, lh.logo, lh.logoMime), org: lh.orgName, foot, ours: new Set() };
}

export function page(x: Ctx, land = false) { const p = x.pdf.addPage(land ? [H, W] : [W, H]); x.ours.add(p); return p; }

/** The navy band across the top; returns the y to start writing below it. */
export function band(x: Ctx, p: PDFPage, title: string, kicker: string, logo = false) {
  const w = p.getWidth(), h = p.getHeight(), bh = logo ? 92 : 64;
  gradientBand(p, 0, h - bh, w, bh, x.C.navyTop, x.C.navyBottom);
  if (logo && x.logo) logoChip(p, x.logo, w - M - 120, h - 20, 110, 34);
  eyebrow(p, kicker, M, h - 26, x.f, x.C.onDarkLabel);
  const tl = wrap(title, x.f.headBold, 15, w - 2 * M - (logo && x.logo ? 140 : 0)).slice(0, 2);
  tl.forEach((ln, i) => p.drawText(ln, { x: M, y: h - 48 - i * 18, size: 15, font: x.f.headBold, color: x.C.white }));
  if (!(logo && x.logo)) { const r = clean(x.org); p.drawText(r, { x: w - M - x.f.semi.widthOfTextAtSize(r, 9), y: h - 30, size: 9, font: x.f.semi, color: x.C.onDark }); }
  else if (logo) { const r = clean(x.org); p.drawText(r, { x: M, y: h - bh + 12, size: 8.5, font: x.f.semi, color: x.C.onDark }); }
  return h - bh - 24;
}

export function finish(x: Ctx) {
  const pages = x.pdf.getPages();
  pages.forEach((p, i) => {
    const w = p.getWidth(), r = `Page ${i + 1} of ${pages.length}`;
    if (x.ours.has(p)) {
      p.drawLine({ start: { x: M, y: 36 }, end: { x: w - M, y: 36 }, thickness: 0.5, color: x.C.line });
      p.drawText(clean(x.foot).slice(0, 110), { x: M, y: 24, size: 7.5, font: x.f.body, color: x.C.muted });
      const pr = `Prepared in Draco  ·  ${r}`;
      p.drawText(pr, { x: w - M - x.f.body.widthOfTextAtSize(pr, 7.5), y: 24, size: 7.5, font: x.f.body, color: x.C.faint });
    } else {
      const tw = x.f.semi.widthOfTextAtSize(r, 7);
      roundRect(p, w - M - tw - 12, 6, tw + 12, 13, 3, { fill: x.C.white, stroke: x.C.line });
      p.drawText(r, { x: w - M - tw - 6, y: 10, size: 7, font: x.f.semi, color: x.C.muted });
    }
  });
}

/** Photos two to a row with caption and time, starting at y on page p; adds pages as needed. Returns the page and y it ended on. */
export async function drawPhotos(x: Ctx, photos: Photo[], p: PDFPage, y: number, cont: () => [PDFPage, number], skipped?: (name: string) => void) {
  const pw = p.getWidth(), gap = 14, cw = (pw - 2 * M - gap) / 2, maxH = 230;
  let col = 0, rowH = 0;
  for (const ph of photos) {
    const b = await photoBytes(ph.path);
    let img: PDFImage | null = null;
    try { if (b) img = await x.pdf.embedJpg(b); } catch { try { if (b) img = await x.pdf.embedPng(b); } catch { img = null; } }
    if (!img) { skipped?.(ph.caption || ph.name); continue; }
    const s = Math.min(cw / img.width, maxH / img.height), iw = img.width * s, ih = img.height * s;
    const capLines = wrap(ph.caption || ph.name, x.f.semi, 8.5, cw).slice(0, 2);
    const ref = (ph as Photo & { ref?: string }).ref;
    const cellH = ih + 14 + capLines.length * 11 + 12 + (ref ? 10 : 0);
    if (col === 0 && y - cellH < 50) { [p, y] = cont(); }
    const cx = M + col * (cw + gap);
    roundRect(p, cx, y - ih - 6, cw, ih + 6, 4, { fill: x.C.panel });
    p.drawImage(img, { x: cx + (cw - iw) / 2, y: y - ih - 3, width: iw, height: ih });
    let ty = y - ih - 18;
    capLines.forEach((ln) => { p.drawText(ln, { x: cx, y: ty, size: 8.5, font: x.f.semi, color: x.C.ink }); ty -= 11; });
    if (ref) { const r = wrap(ref, x.f.body, 7.5, cw)[0] ?? ''; p.drawText(r, { x: cx, y: ty, size: 7.5, font: x.f.body, color: x.C.primary }); ty -= 10; }
    const sub = [ph.taken_at ? new Date(ph.taken_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '', ph.by].filter(Boolean).join(' · ');
    if (sub) p.drawText(clean(sub), { x: cx, y: ty, size: 7.5, font: x.f.body, color: x.C.muted });
    rowH = Math.max(rowH, cellH);
    if (col === 1) { y -= rowH + 6; rowH = 0; col = 0; } else col = 1;
  }
  if (col === 1) y -= rowH + 6;
  return [p, y] as const;
}

/** A PDF or PNG/JPG file appended after the report. */
export async function appendFile(x: Ctx, buf: ArrayBuffer, mime: string, name: string, caption: string): Promise<boolean> {
  const low = name.toLowerCase();
  try {
    if (mime === 'application/pdf' || low.endsWith('.pdf')) {
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      (await x.pdf.copyPages(src, src.getPageIndices())).forEach((pg) => x.pdf.addPage(pg));
      return true;
    }
    if (/^image\/(png|jpe?g)$/.test(mime) || /\.(png|jpe?g)$/.test(low)) {
      const img = mime.includes('png') || low.endsWith('.png') ? await x.pdf.embedPng(buf) : await x.pdf.embedJpg(buf);
      const p = page(x, img.width > img.height), pw = p.getWidth();
      const top = band(x, p, name, caption);
      const s = Math.min((pw - 2 * M) / img.width, (top - 60) / img.height, 1.5);
      p.drawImage(img, { x: (pw - img.width * s) / 2, y: top - img.height * s, width: img.width * s, height: img.height * s });
      return true;
    }
  } catch { /* fall through */ }
  return false;
}

const filesOf = (v: unknown): QcFile[] => (Array.isArray(v) ? v : v ? [v] : []).filter((z): z is QcFile => !!z && typeof z === 'object' && 'path' in z);

export interface RecordPdfInput {
  orgId: string; moduleName: string; t: QcTab; rec: QcRecord; project: { number: string | null; name: string };
  names?: Map<string, string>;
}

/** One QC record as a report. */
export async function qcRecordPdf(o: RecordPdfInput) {
  const title = recordTitle(o.t, o.rec);
  const proj = `${o.project.number ? `${o.project.number} · ` : ''}${o.project.name}`;
  const x = await startPdf(o.orgId, `${o.t.label} ${title}`, `${o.t.label} ${title} · ${proj}`);
  let p = page(x);
  let y = band(x, p, `${o.t.label}: ${title}`, `${o.moduleName}`, true);
  const cont = (): [PDFPage, number] => { p = page(x); return [p, band(x, p, `${o.t.label}: ${title} (continued)`, o.moduleName)]; };
  const need = (h: number) => { if (y - h < 54) [p, y] = cont(); };

  // Project and record facts
  const who = (id?: string | null) => (id && o.names?.get(id)) || '';
  const facts: [string, string][] = [['Project', proj],
    ['Logged', `${new Date(o.rec.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${who(o.rec.created_by) ? ` by ${who(o.rec.created_by)}` : ''}`],
    ['Last changed', `${new Date(o.rec.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${who(o.rec.updated_by) ? ` by ${who(o.rec.updated_by)}` : ''}`]];
  roundRect(p, M, y - facts.length * 17 - 6, W - 2 * M, facts.length * 17 + 14, 8, { fill: x.C.panel, stroke: x.C.panelEdge });
  let fy = y - 6;
  for (const [k, v] of facts) { eyebrow(p, k, M + 12, fy - 2, x.f, x.C.muted, 6.8); p.drawText(clean(v).slice(0, 95), { x: M + 110, y: fy - 3, size: 9, font: x.f.semi, color: x.C.ink }); fy -= 17; }
  y = fy - 18;

  // Fields, in the tab's own groups, two columns (long text full width)
  const colW = (W - 2 * M - 20) / 2;
  for (const g of formGroups(o.t)) {
    const cols = g.cols.filter((c) => c.type !== 'file' && c.type !== 'linkPicker');
    if (!cols.length) continue;
    if (g.title) { need(40); p.drawText(clean(g.title), { x: M, y, size: 11, font: x.f.head, color: x.C.primary }); y -= 6;
      p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: x.C.lineStrong }); y -= 16; }
    let col = 0, rowH = 0;
    for (const c of cols) {
      const val = display(c, o.rec.data[c.key]);
      const full = c.type === 'textarea' || val.length > 60;
      if (full && col === 1) { y -= rowH; col = 0; rowH = 0; }
      const w = full ? W - 2 * M : colW;
      const lines = val ? wrap(val, x.f.body, 9.5, w).slice(0, 40) : ['—'];
      const h = 12 + lines.length * 12 + 8;
      if (col === 0) need(Math.min(h, 200));
      const cx = M + (full ? 0 : col * (colW + 20));
      eyebrow(p, c.label, cx, y, x.f, x.C.muted, 6.8);
      let ly = y - 13;
      for (const ln of lines) { if (ly < 54) { [p, y] = cont(); ly = y - 13; } p.drawText(ln, { x: cx, y: ly, size: 9.5, font: x.f.body, color: val ? x.C.ink : x.C.faint }); ly -= 12; }
      if (full) { y = ly - 8; col = 0; rowH = 0; }
      else { rowH = Math.max(rowH, y - ly + 8); if (col === 1) { y -= rowH; rowH = 0; col = 0; } else col = 1; }
    }
    if (col === 1) y -= rowH;
    y -= 6;
  }

  // Attached files, listed (and appended after the report)
  const fileCols = o.t.cols.filter((c) => c.type === 'file');
  const files = fileCols.flatMap((c) => filesOf(o.rec.data[c.key]).map((fl) => ({ c, fl })));
  if (files.length) {
    need(40); p.drawText('Attached files', { x: M, y, size: 11, font: x.f.head, color: x.C.primary }); y -= 16;
    for (const { c, fl } of files) { need(14); p.drawText(clean(`${c.label}: ${fl.name}`).slice(0, 100), { x: M, y, size: 9, font: x.f.body, color: x.C.ink }); y -= 13; }
    y -= 6;
  }

  // Photos
  const photos = asPhotos(o.rec.data._photos);
  if (photos.length) {
    need(260); p.drawText(`Photos (${photos.length})`, { x: M, y, size: 11, font: x.f.head, color: x.C.primary }); y -= 18;
    [p, y] = await drawPhotos(x, photos, p, y, cont);
  }

  for (const { c, fl } of files) {
    const { data } = await supabase.storage.from('qc-files').download(fl.path);
    if (data) await appendFile(x, await data.arrayBuffer(), fl.type || data.type, fl.name, `${o.t.label} ${title} · ${c.label}`);
  }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `${o.t.label} ${title}`.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') + '.pdf', title: `${o.t.label} ${title}` };
}

/** A whole log: the tab's records as a table, then every record's photos. */
export async function qcLogPdf(o: { orgId: string; moduleName: string; t: QcTab; rows: QcRecord[]; project: { number: string | null; name: string } }) {
  const proj = `${o.project.number ? `${o.project.number} · ` : ''}${o.project.name}`;
  const x = await startPdf(o.orgId, `${o.t.label} log`, `${o.t.label} log · ${proj}`);
  let cols = tableCols(o.t).filter((c) => c.type !== 'file');
  if (cols.length < 2) cols = formCols(o.t).filter((c) => c.type !== 'file' && c.type !== 'linkPicker').slice(0, 8);
  cols = cols.slice(0, 11);
  const land = cols.length > 6;
  let p = page(x, land); const pw = p.getWidth(), avail = pw - 2 * M;
  let y = band(x, p, `${o.t.label} log`, `${o.moduleName} · ${proj}`, true);
  const weight = cols.map((c) => Math.min(3, Math.max(1, c.label.length / 10 + (c.type === 'textarea' ? 1.5 : 0))));
  const widths = weight.map((w) => (w / weight.reduce((a, b) => a + b, 0)) * avail);
  p.drawText(clean(`${o.rows.length} record${o.rows.length === 1 ? '' : 's'} · printed ${new Date().toLocaleDateString()}`), { x: M, y, size: 9, font: x.f.body, color: x.C.muted }); y -= 18;
  const head = () => {
    const hl = cols.map((c, i) => wrap(c.label.toUpperCase(), x.f.semi, 6.8, widths[i]! - 8).slice(0, 2));
    const hh = Math.max(...hl.map((l) => l.length)) * 8.5 + 8;
    roundRect(p, M, y - hh + 10, avail, hh, 4, { fill: x.C.headRow });
    let cx = M + 4; hl.forEach((ls, i) => { ls.forEach((ln, j) => p.drawText(ln, { x: cx, y: y - j * 8.5, size: 6.8, font: x.f.semi, color: x.C.muted })); cx += widths[i]!; });
    y -= hh + 2;
  };
  if (!o.rows.length) p.drawText('No records.', { x: M, y: y - 4, size: 10, font: x.f.body, color: x.C.muted });
  else head();
  for (const r of o.rows) {
    const cells = cols.map((c, i) => wrap(display(c, r.data[c.key]), x.f.body, 8, widths[i]! - 8).slice(0, 4));
    const n = Math.max(1, ...cells.map((l) => l.length));
    if (y - n * 10 - 10 < 52) { p = page(x, land); y = band(x, p, `${o.t.label} log (continued)`, o.moduleName); head(); }
    let cx = M + 4;
    cells.forEach((ls, i) => { ls.forEach((ln, j) => p.drawText(ln, { x: cx, y: y - j * 10, size: 8, font: i === 0 ? x.f.semi : x.f.body, color: x.C.ink })); cx += widths[i]!; });
    const pc = asPhotos(r.data._photos).length;
    if (pc) { const t = `${pc} photo${pc === 1 ? '' : 's'}`; p.drawText(t, { x: M + avail - x.f.body.widthOfTextAtSize(t, 7) - 2, y: y - (n - 1) * 10 - 1, size: 7, font: x.f.body, color: x.C.primary }); }
    const bottom = y - (n - 1) * 10 - 5;
    p.drawLine({ start: { x: M, y: bottom }, end: { x: M + avail, y: bottom }, thickness: 0.4, color: x.C.line });
    y = bottom - 11;
  }
  // Photos, record by record
  const withPhotos = o.rows.filter((r) => asPhotos(r.data._photos).length);
  for (const r of withPhotos) {
    const title = recordTitle(o.t, r);
    p = page(x); y = band(x, p, `Photos: ${o.t.label} ${title}`, o.moduleName);
    const cont = (): [PDFPage, number] => { p = page(x); return [p, band(x, p, `Photos: ${o.t.label} ${title} (continued)`, o.moduleName)]; };
    [p, y] = await drawPhotos(x, asPhotos(r.data._photos), p, y, cont);
  }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `${o.t.label}-log`.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-') + '.pdf', title: `${o.t.label} log` };
}

/** A photo report: the chosen photos, newest day first, a heading per day, each photo labelled with the record it came from. */
export async function photoReportPdf(o: { orgId: string; project: { number: string | null; name: string }; title: string; filter: string;
  photos: (Photo & { ref: string; day: string })[] }) {
  const proj = `${o.project.number ? `${o.project.number} · ` : ''}${o.project.name}`;
  const x = await startPdf(o.orgId, o.title, `${o.title} · ${proj}`);
  let p = page(x);
  let y = band(x, p, o.title, proj, true);
  const cont = (): [PDFPage, number] => { p = page(x); return [p, band(x, p, `${o.title} (continued)`, proj)]; };
  p.drawText(clean(`${o.photos.length} photo${o.photos.length === 1 ? '' : 's'}${o.filter ? ` · ${o.filter}` : ''} · printed ${new Date().toLocaleDateString()}`), { x: M, y, size: 9, font: x.f.body, color: x.C.muted });
  y -= 22;
  const skipped: string[] = [];
  const days = [...new Set(o.photos.map((ph) => ph.day))];
  for (const d of days) {
    if (y < 300) [p, y] = cont();
    const label = new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    p.drawText(clean(label), { x: M, y, size: 11, font: x.f.headBold, color: x.C.ink });
    p.drawLine({ start: { x: M, y: y - 6 }, end: { x: p.getWidth() - M, y: y - 6 }, thickness: 0.5, color: x.C.line });
    y -= 20;
    [p, y] = await drawPhotos(x, o.photos.filter((ph) => ph.day === d), p, y, cont, (n) => skipped.push(n));
    y -= 8;
  }
  if (skipped.length) { if (y < 80) [p, y] = cont(); p.drawText(clean(`Could not read ${skipped.length} photo(s): ${skipped.join(', ')}`).slice(0, 120), { x: M, y, size: 8, font: x.f.body, color: x.C.muted }); }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `${o.project.number ?? 'project'}-photo-report.pdf`.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-') };
}

/** The daily roll-up as a PDF: one section per person, their entries by time, and who confirmed and reviewed the day. */
export async function rollupPdf(o: { orgId: string; orgName: string; day: string; filter: string; projectName: (id: string | null) => string; names: Map<string, string>;
  people: { name: string; items: RollItem[]; self?: Review; admin?: Review }[] }) {
  const label = new Date(`${o.day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const x = await startPdf(o.orgId, `Daily roll-up ${o.day}`, `Daily roll-up · ${label}`);
  let p = page(x);
  let y = band(x, p, `Daily roll-up: ${label}`, o.filter || 'All people and projects', true);
  const cont = (): [PDFPage, number] => { p = page(x); return [p, band(x, p, `Daily roll-up: ${label} (continued)`, o.filter || 'All people and projects')]; };
  const all = o.people.flatMap((q) => q.items);
  const fails = all.filter((i) => i.outcome === 'fail').length;
  p.drawText(clean(`${o.people.length} people · ${all.filter((i) => i.kind !== 'photo' && i.kind !== 'sign').length} entries · ${((n) => `${n} photo${n === 1 ? '' : 's'}`)(all.filter((i) => i.kind === 'photo').reduce((n, i) => n + i.count, 0))} · ${fails} failed result${fails === 1 ? '' : 's'}`),
    { x: M, y, size: 9, font: x.f.body, color: x.C.muted });
  y -= 22;
  const cols = [44, 120, 70, 196, 50]; const heads = ['TIME', 'PROJECT', 'ENTRY', 'RECORD', 'RESULT'];
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  for (const q of o.people) {
    if (y < 150) [p, y] = cont();
    p.drawText(clean(q.name), { x: M, y, size: 12, font: x.f.headBold, color: x.C.ink });
    const rv = [q.self ? `Confirmed by ${q.name} ${time(q.self.updated_at)}` : 'Not confirmed by the person',
      q.admin ? `Reviewed by ${o.names.get(q.admin.reviewer_id) ?? 'manager'} ${time(q.admin.updated_at)}` : 'Not reviewed'].join('  ·  ');
    const rw = x.f.body.widthOfTextAtSize(clean(rv), 7.5);
    p.drawText(clean(rv), { x: W - M - rw, y: y + 1, size: 7.5, font: x.f.body, color: q.admin ? x.C.primary : x.C.muted });
    y -= 16;
    for (const nt of [q.self?.note && `${q.name}: ${q.self.note}`, q.admin?.note && `${o.names.get(q.admin.reviewer_id) ?? 'Manager'}: ${q.admin.note}`].filter(Boolean) as string[]) {
      for (const ln of wrap(nt, x.f.body, 8, W - 2 * M).slice(0, 3)) { p.drawText(ln, { x: M, y, size: 8, font: x.f.body, color: x.C.ink }); y -= 10; }
      y -= 4;
    }
    const head = () => { roundRect(p, M, y - 5, W - 2 * M, 15, 3, { fill: x.C.headRow }); let cx = M + 4;
      heads.forEach((h, i) => { p.drawText(h, { x: cx, y: y, size: 6.8, font: x.f.semi, color: x.C.muted }); cx += cols[i]!; }); y -= 16; };
    head();
    for (const i of q.items) {
      const rec = wrap(`${i.title || '(untitled)'}${i.detail ? ` — ${i.detail}` : ''}`, x.f.body, 8, cols[3]! - 6).slice(0, 3);
      const proj = wrap(o.projectName(i.project_id), x.f.body, 7.5, cols[1]! - 6).slice(0, 2);
      const ent = wrap(`${i.area}: ${i.count > 1 && i.kind !== 'photo' ? (i.action === 'Logged' ? 'Logged, then edited' : `${i.action} x${i.count}`) : i.action}`, x.f.body, 7.5, cols[2]! - 6).slice(0, 3);
      const h = Math.max(rec.length, proj.length, ent.length) * 10 + 4;
      if (y - h < 50) { [p, y] = cont(); head(); }
      let cx = M + 4;
      p.drawText(time(i.at), { x: cx, y, size: 7.5, font: x.f.body, color: x.C.muted }); cx += cols[0]!;
      proj.forEach((ln, j) => p.drawText(ln, { x: cx, y: y - j * 10, size: 7.5, font: x.f.body, color: x.C.ink })); cx += cols[1]!;
      ent.forEach((ln, j) => p.drawText(ln, { x: cx, y: y - j * 10, size: 7.5, font: x.f.body, color: x.C.ink })); cx += cols[2]!;
      rec.forEach((ln, j) => p.drawText(ln, { x: cx, y: y - j * 10, size: 8, font: j ? x.f.body : x.f.semi, color: x.C.ink })); cx += cols[3]!;
      if (i.outcome) p.drawText(i.outcome === 'pass' ? 'Pass' : i.outcome === 'fail' ? 'FAIL' : 'Pending', { x: cx, y, size: 8, font: x.f.semi, color: i.outcome === 'fail' ? x.C.bad : x.C.muted });
      y -= h; p.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.3, color: x.C.line });
    }
    y -= 14;
  }
  if (y < 110) [p, y] = cont();
  y -= 20;
  for (const lbl of ['Reviewed by', 'Date']) { p.drawLine({ start: { x: M, y }, end: { x: M + 220, y }, thickness: 0.6, color: x.C.ink }); p.drawText(lbl, { x: M, y: y - 10, size: 7.5, font: x.f.body, color: x.C.muted }); y -= 34; }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `daily-rollup-${o.day}.pdf` };
}

/** Hand the PDF to the browser to open (new tab) or download. */
export function openPdf(bytes: Uint8Array, fileName: string, download = false) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }));
  if (download) { const a = document.createElement('a'); a.href = url; a.download = fileName; a.click(); }
  else window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}
