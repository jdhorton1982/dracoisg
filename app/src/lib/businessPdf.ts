// PDFs for the business modules: job cost report, purchase order, subcontract
// summary, schedule. Same look as every other Draco PDF.
import { degrees, type PDFPage } from 'pdf-lib';
import { band, finish, page, startPdf, type Ctx } from './recordPdf';
import { clean, roundRect, wrap } from './pdfTheme';
import { fdate, money, type Project } from './pm';
import { CAT_LABEL, poTotal, subCommitted, type JobCost, type PurchaseOrder, type SubInvoice, type Subcontract } from './jobcost';

const M = 46;
const projLabel = (p: Pick<Project, 'number' | 'name'>) => `${p.number ? `${p.number} · ` : ''}${p.name}`;

interface Col { label: string; w: number; num?: boolean }
/** A table with a repeating header row; returns the page and y it ended on. */
function table(x: Ctx, p: PDFPage, y: number, cols: Col[], rows: string[][], cont: () => [PDFPage, number], opts: { bold?: (i: number) => boolean } = {}) {
  const pw = p.getWidth(), avail = pw - 2 * M, tw = cols.reduce((s, c) => s + c.w, 0);
  const ws = cols.map((c) => (c.w / tw) * avail);
  const head = () => {
    roundRect(p, M, y - 5, avail, 15, 3, { fill: x.C.headRow });
    let cx = M + 4; cols.forEach((c, i) => { const t = c.label.toUpperCase(); const w = x.f.semi.widthOfTextAtSize(t, 6.8);
      p.drawText(t, { x: c.num ? cx + ws[i]! - 8 - w : cx, y, size: 6.8, font: x.f.semi, color: x.C.muted }); cx += ws[i]!; });
    y -= 16;
  };
  head();
  rows.forEach((r, ri) => {
    const cells = r.map((v, i) => wrap(clean(v ?? ''), x.f.body, 8, ws[i]! - 8).slice(0, 3));
    const h = Math.max(1, ...cells.map((c) => c.length)) * 10 + 4;
    if (y - h < 50) { [p, y] = cont(); head(); }
    let cx = M + 4;
    cells.forEach((ls, i) => { ls.forEach((ln, j) => { const f = opts.bold?.(ri) ? x.f.semi : x.f.body; const w = f.widthOfTextAtSize(ln, 8);
      p.drawText(ln, { x: cols[i]!.num ? cx + ws[i]! - 8 - w : cx, y: y - j * 10, size: 8, font: f, color: x.C.ink }); }); cx += ws[i]!; });
    y -= h; p.drawLine({ start: { x: M, y: y + 6 }, end: { x: pw - M, y: y + 6 }, thickness: 0.3, color: x.C.line });
  });
  return [p, y] as const;
}
function facts(x: Ctx, p: PDFPage, y: number, pairs: [string, string][]) {
  const pw = p.getWidth(); const colW = (pw - 2 * M) / 2;
  pairs.forEach(([k, v], i) => { const cx = M + (i % 2) * colW; const cy = y - Math.floor(i / 2) * 26;
    p.drawText(k.toUpperCase(), { x: cx, y: cy, size: 6.8, font: x.f.semi, color: x.C.muted });
    p.drawText(clean(v || '—').slice(0, 70), { x: cx, y: cy - 11, size: 9.5, font: x.f.semi, color: x.C.ink }); });
  return y - Math.ceil(pairs.length / 2) * 26 - 8;
}

export async function jobCostPdf(p: Project, jc: JobCost) {
  const x = await startPdf(p.org_id, `Job cost report ${projLabel(p)}`, `Job cost report · ${projLabel(p)}`);
  let pg = page(x, true); let y = band(x, pg, 'Job cost report', `${projLabel(p)} · ${new Date().toLocaleDateString()}`, true);
  const cont = (): [PDFPage, number] => { pg = page(x, true); return [pg, band(x, pg, 'Job cost report (continued)', projLabel(p))]; };
  const T = jc.totals, R = jc.revenue;
  y = facts(x, pg, y, [['Revised contract', money(R.revised)], ['Billed to date', money(R.billed)], ['Budget', money(T.budget)], ['Committed', money(T.committed)],
    ['Actual cost', money(T.actual)], ['Projected cost', money(T.projected)], ['Variance to budget', money(T.variance)], ['Projected margin', `${money(R.margin)}${R.marginPct != null ? ` (${R.marginPct.toFixed(1)}%)` : ''}`]]);
  const rows = jc.lines.map((l) => [l.code, l.description, CAT_LABEL[l.category], money(l.budget), l.committed ? money(l.committed) : '', money(l.actual),
    l.pctSpent == null ? '' : `${Math.round(l.pctSpent)}%`, money(l.projected), money(l.variance)]);
  rows.push(['TOTAL', '', '', money(T.budget), money(T.committed), money(T.actual), T.budget ? `${Math.round((T.actual / T.budget) * 100)}%` : '', money(T.projected), money(T.variance)]);
  [pg, y] = table(x, pg, y, [{ label: 'Code', w: 9 }, { label: 'Description', w: 26 }, { label: 'Category', w: 11 }, { label: 'Budget', w: 11, num: true }, { label: 'Committed', w: 11, num: true },
    { label: 'Actual', w: 11, num: true }, { label: '% spent', w: 7, num: true }, { label: 'Projected', w: 11, num: true }, { label: 'Variance', w: 11, num: true }], rows, cont, { bold: (i) => i === rows.length - 1 });
  if (y < 80) [pg, y] = cont();
  for (const ln of wrap('Projected cost is the larger of the budget and actual cost plus what is still open on subcontracts and purchase orders. Labor is costed from submitted and approved timesheets; equipment from usage logged on this job.', x.f.body, 7.5, pg.getWidth() - 2 * M))
    { pg.drawText(ln, { x: M, y: y - 6, size: 7.5, font: x.f.body, color: x.C.muted }); y -= 10; }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `job-cost-${p.number ?? 'project'}.pdf`.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-') };
}

export async function purchaseOrderPdf(p: Project, po: PurchaseOrder, vendor: string) {
  const x = await startPdf(p.org_id, `Purchase order ${po.number}`, `Purchase order ${po.number} · ${projLabel(p)}`);
  let pg = page(x); let y = band(x, pg, `Purchase order ${po.number}`, projLabel(p), true);
  const cont = (): [PDFPage, number] => { pg = page(x); return [pg, band(x, pg, `Purchase order ${po.number} (continued)`, projLabel(p))]; };
  y = facts(x, pg, y, [['Vendor', vendor || po.vendor || ''], ['Status', po.status], ['Issued', fdate(po.issued_on)], ['Need by', fdate(po.need_by)],
    ['Ship to', po.ship_to ?? ''], ['Cost code', po.code ?? '']]);
  const rows = po.lines.map((l, i) => [String(i + 1), l.item ?? '', l.description, String(l.qty ?? ''), l.unit ?? '', money(Number(l.unit_price), 2), money(Number(l.qty) * Number(l.unit_price), 2)]);
  [pg, y] = table(x, pg, y, [{ label: '#', w: 4 }, { label: 'Item', w: 12 }, { label: 'Description', w: 40 }, { label: 'Qty', w: 8, num: true }, { label: 'Unit', w: 7 },
    { label: 'Unit price', w: 13, num: true }, { label: 'Amount', w: 14, num: true }], rows, cont);
  const sub = po.lines.reduce((t, l) => t + Number(l.qty) * Number(l.unit_price), 0);
  for (const [k, v] of [['Subtotal', sub], ['Tax', Number(po.tax)], ['Freight', Number(po.freight)], ['Total', poTotal(po)]] as [string, number][]) {
    if (y < 60) [pg, y] = cont();
    const t = money(v, 2); const w = x.f.semi.widthOfTextAtSize(t, 9.5);
    pg.drawText(k, { x: pg.getWidth() - M - 170, y: y - 4, size: 9, font: x.f.body, color: x.C.muted });
    pg.drawText(t, { x: pg.getWidth() - M - 8 - w, y: y - 4, size: 9.5, font: x.f.semi, color: x.C.ink }); y -= 14;
  }
  if (po.notes) { y -= 8; for (const ln of wrap(po.notes, x.f.body, 8.5, pg.getWidth() - 2 * M).slice(0, 12)) { if (y < 60) [pg, y] = cont(); pg.drawText(ln, { x: M, y, size: 8.5, font: x.f.body, color: x.C.ink }); y -= 11; } }
  if (y < 110) [pg, y] = cont();
  y -= 30;
  for (const lbl of ['Authorized by', 'Date']) { pg.drawLine({ start: { x: M, y }, end: { x: M + 220, y }, thickness: 0.6, color: x.C.ink }); pg.drawText(lbl, { x: M, y: y - 10, size: 7.5, font: x.f.body, color: x.C.muted }); y -= 34; }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `PO-${po.number}.pdf`.replace(/[^\w.\- ]+/g, '') };
}

export async function subcontractPdf(p: Project, s: Subcontract, company: string, invoices: SubInvoice[]) {
  const x = await startPdf(p.org_id, `Subcontract ${s.number}`, `Subcontract ${s.number} · ${projLabel(p)}`);
  let pg = page(x); let y = band(x, pg, `Subcontract ${s.number}: ${company}`, projLabel(p), true);
  const cont = (): [PDFPage, number] => { pg = page(x); return [pg, band(x, pg, `Subcontract ${s.number} (continued)`, projLabel(p))]; };
  const ins = s.data.insurance ?? {};
  const billed = invoices.filter((i) => i.status === 'Approved' || i.status === 'Paid').reduce((t, i) => t + Number(i.work_this_period), 0);
  const held = invoices.filter((i) => i.status === 'Approved' || i.status === 'Paid').reduce((t, i) => t + Number(i.retainage_held), 0);
  y = facts(x, pg, y, [['Status', s.status], ['Cost code', s.code ?? ''], ['Original amount', money(Number(s.original_amount), 2)], ['Revised amount', money(subCommitted(s) || Number(s.original_amount), 2)],
    ['Billed to date', money(billed, 2)], ['Retainage held', money(held, 2)], ['Start', fdate(s.start_on)], ['Finish', fdate(s.finish_on)],
    ['General liability expires', fdate(ins.gl)], ['Auto expires', fdate(ins.auto)], ['Workers comp expires', fdate(ins.wc)], ['Umbrella expires', fdate(ins.umbrella)]]);
  if (s.scope) { for (const ln of wrap(`Scope: ${s.scope}`, x.f.body, 9, pg.getWidth() - 2 * M).slice(0, 8)) { pg.drawText(ln, { x: M, y, size: 9, font: x.f.body, color: x.C.ink }); y -= 12; } y -= 8; }
  if ((s.data.changes ?? []).length) {
    pg.drawText('Change orders', { x: M, y, size: 11, font: x.f.headBold, color: x.C.ink }); y -= 16;
    [pg, y] = table(x, pg, y, [{ label: 'No.', w: 10 }, { label: 'Description', w: 60 }, { label: 'Status', w: 14 }, { label: 'Amount', w: 16, num: true }],
      (s.data.changes ?? []).map((c) => [c.no, c.description, c.status, money(Number(c.amount), 2)]), cont);
    y -= 10;
  }
  if (invoices.length) {
    if (y < 120) [pg, y] = cont();
    pg.drawText('Pay applications', { x: M, y, size: 11, font: x.f.headBold, color: x.C.ink }); y -= 16;
    [pg, y] = table(x, pg, y, [{ label: 'No.', w: 8 }, { label: 'Period to', w: 16 }, { label: 'Work this period', w: 20, num: true }, { label: 'Retainage', w: 16, num: true },
      { label: 'Status', w: 14 }, { label: 'Lien waiver', w: 14 }, { label: 'Paid', w: 14 }],
      invoices.map((i) => [String(i.number), fdate(i.period_to), money(Number(i.work_this_period), 2), money(Number(i.retainage_held), 2), i.status, i.waiver, fdate(i.paid_on)]), cont);
  }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `subcontract-${s.number}.pdf`.replace(/[^\w.\- ]+/g, '') };
}

export async function schedulePdf(p: Project, acts: { code: string; name: string; wbs: string | null; start_on: string; finish_on: string; pct_complete: number; milestone: boolean; responsible: string | null; baseline_finish: string | null }[]) {
  const x = await startPdf(p.org_id, `Schedule ${projLabel(p)}`, `Schedule · ${projLabel(p)}`);
  let pg = page(x, true); let y = band(x, pg, 'Project schedule', `${projLabel(p)} · ${new Date().toLocaleDateString()}`, true);
  const cont = (): [PDFPage, number] => { pg = page(x, true); return [pg, band(x, pg, 'Project schedule (continued)', projLabel(p))]; };
  if (!acts.length) { finish(x); return { bytes: await x.pdf.save(), fileName: 'schedule.pdf' }; }
  const t0 = Math.min(...acts.map((a) => +new Date(a.start_on))), t1 = Math.max(...acts.map((a) => +new Date(a.finish_on))) + 864e5;
  const pw = pg.getWidth(), barX = M + 330, barW = pw - M - barX;
  const xOf = (d: string, end = false) => barX + ((+new Date(d) + (end ? 864e5 : 0) - t0) / (t1 - t0)) * barW;
  const head = () => { roundRect(pg, M, y - 5, pw - 2 * M, 15, 3, { fill: x.C.headRow });
    [['CODE', M + 4], ['ACTIVITY', M + 50], ['START', M + 205], ['FINISH', M + 250], ['%', M + 300]].forEach(([t, cx]) => pg.drawText(String(t), { x: Number(cx), y, size: 6.8, font: x.f.semi, color: x.C.muted }));
    // month ticks
    const d = new Date(t0); d.setDate(1);
    while (+d < t1) { if (+d >= t0) { const tx = barX + ((+d - t0) / (t1 - t0)) * barW; pg.drawText(d.toLocaleDateString(undefined, { month: 'short' }), { x: tx + 2, y, size: 6.5, font: x.f.semi, color: x.C.muted }); } d.setMonth(d.getMonth() + 1); }
    y -= 16; };
  head();
  for (const a of acts) {
    if (y < 50) { [pg, y] = cont(); head(); }
    pg.drawText(clean(a.code).slice(0, 10), { x: M + 4, y, size: 7.5, font: x.f.body, color: x.C.muted });
    pg.drawText(clean(a.name).slice(0, 34), { x: M + 50, y, size: 8, font: a.milestone ? x.f.semi : x.f.body, color: x.C.ink });
    pg.drawText(fdate(a.start_on).replace(/, \d{4}/, ''), { x: M + 205, y, size: 7.5, font: x.f.body, color: x.C.ink });
    pg.drawText(fdate(a.finish_on).replace(/, \d{4}/, ''), { x: M + 250, y, size: 7.5, font: x.f.body, color: x.C.ink });
    pg.drawText(`${Math.round(a.pct_complete)}`, { x: M + 300, y, size: 7.5, font: x.f.body, color: x.C.ink });
    const x0 = xOf(a.start_on), x1 = xOf(a.finish_on, true);
    if (a.milestone) { const cx = x0; pg.drawRectangle({ x: cx - 3, y: y - 1, width: 6, height: 6, color: x.C.ink, rotate: degrees(45) }); }
    else {
      pg.drawRectangle({ x: x0, y: y - 2, width: Math.max(2, x1 - x0), height: 8, color: x.C.panel, borderColor: x.C.primary, borderWidth: 0.6 });
      if (a.pct_complete > 0) pg.drawRectangle({ x: x0, y: y - 2, width: Math.max(1, (x1 - x0) * a.pct_complete / 100), height: 8, color: x.C.primary });
    }
    y -= 14; pg.drawLine({ start: { x: M, y: y + 5 }, end: { x: pw - M, y: y + 5 }, thickness: 0.2, color: x.C.line });
  }
  finish(x);
  return { bytes: await x.pdf.save(), fileName: `schedule-${p.number ?? 'project'}.pdf`.replace(/[^\w.\- ]+/g, '') };
}
