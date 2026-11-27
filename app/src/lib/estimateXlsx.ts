// The estimate as an Excel workbook with live formulas — Black Bull's
// exportEstimateXlsx, sheet for sheet and formula for formula, written with
// ExcelJS. Sheets: Summary, Estimate Detail, General Conditions, Trade Scopes,
// Assumptions & RFIs, Labor Rates. Change a quantity, rate or markup in Excel
// and the bid recalculates.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Worksheet, CellValue } from 'exceljs';
import { SCEN, calcEstimate, type Estimate } from './estimate';
import { palette, type DocColors, type DocPalette } from './docColors';

type Any = Record<string, any>;
const N = (v: unknown) => { const x = parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return isNaN(x) ? 0 : x; };
const col = (i: number) => { let s = '', n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const colIdx = (c: string) => c.split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;

// Draco's colours: navy header rows, indigo inputs, lavender totals, navy tabs.
// Set per workbook from the company's document colours (see estimateWorkbook).
let BLUE = { argb: 'FF3B4FD0' }, NAVY = 'FF16264F';
let HEAD = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: NAVY } };
let TOTAL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFEEF0FB' } };
const argb = (h: string) => 'FF' + h.slice(1).toUpperCase();
function useColors(pal: DocPalette) {
  NAVY = argb(pal.headerTop); BLUE = { argb: argb(pal.accent) };
  HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; TOTAL = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(pal.totalRow) } };
}
const MONEY = '#,##0;[Red](#,##0)', MONEY2 = '#,##0.00', PCT = '0.0%';

/** Write a row of values at 0-based row r (like SheetJS sheet_add_aoa). */
function put(ws: Worksheet, r: number, values: CellValue[], c0 = 0) {
  values.forEach((v, i) => { if (v !== null && v !== undefined) ws.getCell(r + 1, c0 + i + 1).value = v; });
}
const fx = (ws: Worksheet, r: number, c: number, formula: string, fmt = MONEY) => { const cell = ws.getCell(r + 1, c + 1); cell.value = { formula }; cell.numFmt = fmt; };
const widths = (ws: Worksheet, w: number[]) => w.forEach((x, i) => { ws.getColumn(i + 1).width = x; });
const title = (ws: Worksheet, r: number) => { const row = ws.getRow(r + 1); row.font = { bold: true, size: 15, color: { argb: NAVY } }; row.height = 24; };
const totalRow = (ws: Worksheet, r: number, n: number, size = 11) => { for (let i = 1; i <= n; i++) { const c = ws.getCell(r + 1, i); c.fill = TOTAL; c.font = { ...(c.font ?? {}), bold: true, size, color: { argb: NAVY } }; } };
const header = (ws: Worksheet, r: number, n: number) => { ws.getRow(r + 1).height = 30; for (let i = 1; i <= n; i++) { const c = ws.getCell(r + 1, i); c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = HEAD; c.alignment = { wrapText: true, vertical: 'middle' }; } };
const input = (ws: Worksheet, r: number, cols: number[]) => cols.forEach((c) => { ws.getCell(r + 1, c + 1).font = { color: BLUE }; });

export async function estimateWorkbook(e: Estimate, project: { number?: string | null; name: string; location?: string | null; delivery?: string | null }, company: string, colors?: DocColors | null) {
  const { Workbook } = await import('exceljs');
  useColors(palette(colors));
  const c = calcEstimate(e);
  const wb = new Workbook(); wb.creator = company; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const meta: Any = e.meta ?? {}, inputs: Any = e.inputs ?? {}, labor: Any = e.labor ?? {};
  const sk = e.scenario || 'base';

  // Sheets are created in the order they show; filled below.
  const wsS = wb.addWorksheet('Summary'), wsD = wb.addWorksheet('Estimate Detail'), wsG = wb.addWorksheet('General Conditions');
  const wsT = wb.addWorksheet('Trade Scopes'), wsA = wb.addWorksheet('Assumptions & RFIs'), wsL = wb.addWorksheet('Labor Rates');
  for (const w of [wsS, wsD, wsG, wsT, wsA, wsL]) { w.properties.tabColor = { argb: w === wsS ? BLUE.argb : NAVY }; }
  wsS.views = [{ showGridLines: false }];

  // ---------- Labor Rates ----------
  put(wsL, 0, ['Labor Rates — ' + company]); title(wsL, 0);
  put(wsL, 1, ['Loaded rate = Effective Base × (1 + burden) + Effective Fringe + per diem. Effective = whichever of WD or market has the higher total.']);
  put(wsL, 3, ['Payroll burden on base wage', null, null, null, null, N(labor.burden)]); wsL.getCell(4, 6).numFmt = PCT;
  put(wsL, 4, ['Per diem / travel allowance ($/hr)', null, null, null, null, N(labor.perDiem)]); wsL.getCell(5, 6).numFmt = MONEY2;
  put(wsL, 5, ['Labor productivity factor', null, null, null, null, N(labor.productivity) || 1]);
  [3, 4, 5].forEach((r) => input(wsL, r, [5]));
  put(wsL, 6, ['Code', 'Craft', 'WD Classification', 'WD Base $/hr', 'WD Fringe $/hr', 'WD Total $/hr', 'Market Base $/hr', 'Market Fringe $/hr', 'Eff. Base $/hr', 'Eff. Fringe $/hr', 'Loaded Rate $/hr', 'Notes']); header(wsL, 6, 12);
  const rates: Any[] = labor.rates ?? [];
  rates.forEach((r, i) => {
    const R = 7 + i, n = R + 1;
    put(wsL, R, [r.code, r.craft, r.wd, N(r.dbBase), N(r.dbFringe), null, N(r.mktBase), N(r.mktFringe), null, null, null, r.notes ?? '']);
    input(wsL, R, [3, 4, 6, 7]); [3, 4, 6, 7].forEach((ci) => { wsL.getCell(n, ci + 1).numFmt = MONEY2; });
    fx(wsL, R, 5, `D${n}+E${n}`, MONEY2); fx(wsL, R, 8, `IF(F${n}>G${n}+H${n},D${n},G${n})`, MONEY2);
    fx(wsL, R, 9, `IF(F${n}>G${n}+H${n},E${n},H${n})`, MONEY2); fx(wsL, R, 10, `I${n}*(1+$F$4)+J${n}+$F$5`, MONEY2);
  });
  const lastL = 7 + rates.length;
  widths(wsL, [8, 30, 30, 11, 11, 11, 12, 12, 11, 11, 13, 36]);

  // ---------- Estimate Detail ----------
  put(wsD, 0, ['Estimate Detail — ' + (meta.title || project.name)]); title(wsD, 0);
  put(wsD, 1, ['Blue = editable input. Line Total = Material + Labor + Equipment + Sub Quote + Sub OH&P. Labor $ = MH × loaded rate × productivity.']);
  put(wsD, 3, ['Item', 'Div', 'Bid Package / Trade', 'Description / Scope', 'Qty', 'Unit', "Mat'l $/Unit", 'Material $', 'MH/Unit', 'Total MH', 'Craft', 'Loaded Rate', 'Labor $', 'Equip $/Unit', 'Equipment $', 'Sub Quote $/Unit', 'Sub Quote $', 'Perform', 'Sub OH&P $', 'Line Total $', 'Deduct CLIN', 'Basis / Source']);
  header(wsD, 3, 22); wsD.views = [{ state: 'frozen', ySplit: 4 }];
  let R = 4; const firstD = 5;
  const order = [...e.divisions.map((d) => d.div), ...Object.keys(c.byDiv).filter((d) => !e.divisions.find((x) => x.div === d))];
  for (const dv of order) {
    const ls = e.lines.filter((l) => l.div === dv); if (!ls.length) continue;
    const dn = e.divisions.find((x) => x.div === dv)?.name || '';
    put(wsD, R, [`DIVISION ${dv} - ${dn.toUpperCase()}`]); wsD.getRow(R + 1).font = { bold: true, color: BLUE }; R++;
    const start = R;
    for (const l of ls) {
      const n = R + 1;
      put(wsD, R, [l.item, l.div, l.pkg, l.desc, N(l.qty), l.unit, N(l.matUnit), null, N(l.mhUnit), null, l.craft, null, null, N(l.equipUnit), null, N(l.subUnit), null, l.perform, null, null, l.deduct ?? '', l.basis ?? '']);
      input(wsD, R, [4, 6, 8, 13, 15, 17]);
      fx(wsD, R, 7, `E${n}*G${n}`); fx(wsD, R, 9, `E${n}*I${n}`, '#,##0.0');
      fx(wsD, R, 11, `IFERROR(INDEX('Labor Rates'!$K$8:$K$${lastL},MATCH(K${n},'Labor Rates'!$A$8:$A$${lastL},0)),0)`, MONEY2);
      fx(wsD, R, 12, `J${n}*L${n}*'Labor Rates'!$F$6`); fx(wsD, R, 14, `E${n}*N${n}`); fx(wsD, R, 16, `E${n}*P${n}`);
      fx(wsD, R, 18, `IF(R${n}="Sub",(H${n}+M${n}+O${n})*Summary!$C$12,0)`); fx(wsD, R, 19, `H${n}+M${n}+O${n}+Q${n}+S${n}`);
      R++;
    }
    const n1 = start + 1, n2 = R;
    put(wsD, R, [null, null, null, `Subtotal Division ${dv}`]); totalRow(wsD, R, 22);
    [7, 9, 12, 14, 16, 18, 19].forEach((ci) => fx(wsD, R, ci, `SUM(${col(ci)}${n1}:${col(ci)}${n2})`, ci === 9 ? '#,##0.0' : MONEY));
    R += 2;
  }
  const lastD = R;
  widths(wsD, [8, 5, 26, 46, 8, 6, 11, 12, 8, 9, 7, 10, 12, 11, 12, 12, 12, 7, 11, 13, 8, 40]);
  const rng = (cc: string) => `'Estimate Detail'!$${cc}$${firstD}:$${cc}$${lastD}`;

  // ---------- General Conditions ----------
  put(wsG, 0, ['Division 01 - General Conditions / General Requirements']); title(wsG, 0);
  put(wsG, 1, ['Time-related costs × contract months (DUR) or active field months (ACT)']);
  put(wsG, 3, ['Contract duration (calendar days)', null, null, null, N(e.gc.durationDays)]);
  put(wsG, 4, ['Contract duration (months)']); fx(wsG, 4, 4, 'E4/(365.25/12)', '0.00');
  put(wsG, 5, ['Active field months', null, null, null, N(e.gc.activeMonths)]); input(wsG, 3, [4]); input(wsG, 5, [4]);
  put(wsG, 7, ['Cat.', 'Description', 'Qty', 'Unit', 'Rate $', 'Extended $', 'Basis / Spec Reference']); header(wsG, 7, 7);
  const gcl: Any[] = e.gc.lines ?? [];
  gcl.forEach((g, i) => {
    const r = 8 + i, n = r + 1;
    put(wsG, r, [g.cat, g.desc, null, g.unit, N(g.rate), null, g.basis ?? '']); input(wsG, r, [4]); wsG.getCell(n, 5).numFmt = MONEY2;
    if (g.qty === 'DUR') fx(wsG, r, 2, '$E$5', '0.00'); else if (g.qty === 'ACT') fx(wsG, r, 2, '$E$6', '0.00'); else { wsG.getCell(n, 3).value = N(g.qty); input(wsG, r, [2]); }
    fx(wsG, r, 5, `C${n}*E${n}`);
  });
  const gcTotRow = 8 + gcl.length;
  put(wsG, gcTotRow, [null, 'TOTAL GENERAL CONDITIONS']);
  fx(wsG, gcTotRow, 5, `SUM(F9:F${gcTotRow})`); totalRow(wsG, gcTotRow, 7);
  widths(wsG, [7, 50, 9, 6, 11, 14, 40]);

  // ---------- Summary ----------
  const scenName = SCEN.find((s) => s[0] === sk)?.[1] ?? 'Base Case';
  put(wsS, 0, ['GENERAL CONTRACTOR BID ESTIMATE - SUMMARY']); title(wsS, 0);
  put(wsS, 1, [meta.title || `${project.number ?? ''} ${project.name}`.trim()]); wsS.getRow(2).font = { bold: true };
  put(wsS, 2, ['Location', null, meta.location || project.location || '']);
  put(wsS, 3, ['Delivery / Type', null, meta.delivery || project.delivery || '']);
  put(wsS, 4, ['Building', null, meta.building || '']);
  put(wsS, 5, ['Governing documents', null, meta.docs || '']);
  put(wsS, 6, ['Pricing date / Class', null, meta.pricing || e.date || '']);
  put(wsS, 8, ['MARKUP & PROJECT INPUTS', null, null, null, null, null, 'Scenario:', scenName]); wsS.getRow(9).font = { bold: true, color: BLUE };
  put(wsS, 9, [null, 'Gross building area (SF)', N(inputs.gsf)]);
  put(wsS, 10, [null, `Units (${inputs.unitLabel || 'unit'})`, N(inputs.units)]);
  put(wsS, 11, [null, 'Subcontractor OH&P on subcontracted Mat/Lab/Equip', N(inputs.subOHP), "Applied in Estimate Detail on 'Sub' lines"]);
  wsS.getCell(12, 3).numFmt = PCT; [9, 10, 11].forEach((r) => input(wsS, r, [2]));
  e.markups.forEach((m: Any, i: number) => {
    put(wsS, 12 + i, [null, m.name, N(m[sk]), m.basis ?? '', 'Cons.', N(m.cons), 'Base', N(m.base), 'Aggr.', N(m.agg)]);
    input(wsS, 12 + i, [2]); [3, 6, 8, 10].forEach((ci) => { wsS.getCell(13 + i, ci).numFmt = PCT; });
  });
  let r = 12 + e.markups.length + 1;
  put(wsS, r, ['Div', 'Description', 'Material $', 'Labor $', 'Equipment $', 'Sub Quotes $', 'Sub OH&P $', 'Total $', '$/GSF', '% of Total']); header(wsS, r, 10); r++;
  const divStart = r;
  const divsOut = order.filter((dv) => c.byDiv[dv]);
  for (const dv of divsOut) {
    const n = r + 1;
    put(wsS, r, [dv, e.divisions.find((x) => x.div === dv)?.name || '']);
    ([['C', 'H'], ['D', 'M'], ['E', 'O'], ['F', 'Q'], ['G', 'S'], ['H', 'T']] as const).forEach(([sc, dc]) => fx(wsS, r, colIdx(sc), `SUMIFS(${rng(dc)},${rng('B')},A${n})`));
    fx(wsS, r, 8, `IF($C$10>0,H${n}/$C$10,0)`, MONEY2);
    r++;
  }
  const divEnd = r, totRow = r + 1;
  put(wsS, r, [null, 'TOTAL DIRECT TRADE COST']);
  ['C', 'D', 'E', 'F', 'G', 'H'].forEach((cc) => fx(wsS, r, colIdx(cc), `SUM(${cc}${divStart + 1}:${cc}${divEnd})`)); totalRow(wsS, r, 10); r++;
  put(wsS, r, ['01', 'General Conditions / General Requirements']); fx(wsS, r, 7, `'General Conditions'!$F$${gcTotRow + 1}`); r++;
  const fieldRow = r + 1;
  put(wsS, r, [null, 'SUBTOTAL - FIELD COST']); fx(wsS, r, 7, `H${totRow}+H${totRow + 1}`); totalRow(wsS, r, 10); r++;
  e.markups.forEach((m: Any, i: number) => {
    const n = r + 1;
    put(wsS, r, [null, m.name]); fx(wsS, r, 6, `C${13 + i}`, PCT);
    fx(wsS, r, 7, m.on === 'materials' ? `C${totRow}*G${n}` : `SUM(H${fieldRow}:H${n - 1})*G${n}`); r++;
  });
  const bidRow = r + 1;
  put(wsS, r, [null, 'TOTAL BID']); fx(wsS, r, 7, `ROUND(SUM(H${fieldRow}:H${r}),0)`);
  for (let i = 1; i <= 10; i++) { const cc = wsS.getCell(r + 1, i); cc.fill = HEAD; cc.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }; } wsS.getRow(r + 1).height = 22; r++;
  put(wsS, r, [null, 'Cost per unit']); fx(wsS, r, 7, `IF(C11>0,H${bidRow}/C11,0)`, MONEY2); r++;
  put(wsS, r, [null, 'Markup multiplier on field cost (used for alternate credits)']);
  const mults = e.markups.map((m: Any, i: number) => (m.on === 'materials' ? null : `(1+C${13 + i})`)).filter(Boolean);
  fx(wsS, r, 7, mults.join('*') || '1', '0.0000'); r++;
  divsOut.forEach((_, i) => fx(wsS, divStart + i, 9, `IF(H${divStart + i + 1}=0,"",H${divStart + i + 1}/$H$${totRow})`, PCT));
  if (c.alternates.length) {
    r++;
    put(wsS, r, ['BID SCHEDULE - alternates']); wsS.getRow(r + 1).font = { bold: true }; r++;
    put(wsS, r, ['CLIN', 'Description', null, null, null, null, 'Credit $', 'Bid Amount $']); header(wsS, r, 8); r++;
    put(wsS, r, ['Base', 'Base bid']); fx(wsS, r, 7, `H${bidRow}`); r++;
    for (const a of c.alternates as Any[]) { put(wsS, r, [a.clin, a.desc, null, null, null, null, a.credit]); wsS.getCell(r + 1, 7).numFmt = MONEY; fx(wsS, r, 7, `-G${r + 1}`); r++; }
  }
  widths(wsS, [6, 52, 14, 14, 14, 14, 14, 15, 10, 10]);

  // ---------- Assumptions ----------
  put(wsA, 0, ['Assumptions, Exclusions, Clarifications & Recommended Pre-Bid RFIs']); title(wsA, 0);
  let ar = 2;
  for (const t of ['Assumption', 'Exclusion', 'Clarification', 'Pre-bid RFI']) {
    const rows = (e.assumptions ?? []).filter((a: Any) => a.type === t); if (!rows.length) continue;
    put(wsA, ar, [t.toUpperCase() + 'S']); wsA.getRow(ar + 1).font = { bold: true }; ar++;
    rows.forEach((a: Any, i: number) => { put(wsA, ar, [i + 1, a.topic, a.text]); wsA.getCell(ar + 1, 3).alignment = { wrapText: true }; ar++; });
    ar++;
  }
  widths(wsA, [5, 22, 120]);

  // ---------- Trade Scopes ----------
  put(wsT, 0, ['Trade Packages - Scope, Assumptions & Rollup']); title(wsT, 0);
  put(wsT, 1, ['Costs roll up live from Estimate Detail by the Bid Package / Trade column']);
  put(wsT, 3, ['Bid Package / Trade', 'CSI Sections', 'Perform', 'Scope Inclusions', 'Exclusions / By Others', 'Major Materials & Equipment', 'Material $', 'Labor $', 'Equip $', 'Sub Quote $', 'Sub OH&P $', 'Package Total $', 'Labor MH']);
  header(wsT, 3, 13);
  const pkgs: Any[] = e.packages ?? [];
  const names = [...new Set([...pkgs.map((p) => p.name), ...e.lines.map((l) => l.pkg)])].filter(Boolean) as string[];
  names.forEach((nm, i) => {
    const pk = pkgs.find((x) => x.name === nm) ?? {}, rr = 4 + i, n = rr + 1;
    put(wsT, rr, [nm, pk.csi || '', pk.perform || '', pk.incl || '', pk.excl || '', pk.materials || '']);
    ([['G', 'H'], ['H', 'M'], ['I', 'O'], ['J', 'Q'], ['K', 'S'], ['L', 'T'], ['M', 'J']] as const).forEach(([tc, dc]) =>
      fx(wsT, rr, colIdx(tc), `SUMIFS(${rng(dc)},${rng('C')},A${n})`, tc === 'M' ? '#,##0.0' : MONEY));
    [3, 4, 5].forEach((ci) => { wsT.getCell(n, ci + 1).alignment = { wrapText: true, vertical: 'top' }; });
  });
  widths(wsT, [30, 22, 8, 50, 40, 40, 12, 12, 12, 12, 12, 14, 10]);

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export const workbookName = (projectNumber: string | null | undefined, e: Pick<Estimate, 'name' | 'rev'>) =>
  `${projectNumber ? projectNumber + '_' : ''}${(e.name || 'Estimate').replace(/[^\w]+/g, '_')}_Rev${e.rev}.xlsx`;
