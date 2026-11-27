// Proposals, from Black Bull's estimate.js (newProposal / printProposal):
// drafted from an estimate's selected pricing scenario, edited, then printed
// as a PDF on the company letterhead and filed in the project's documents.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { PDFDocument, type PDFPage } from 'pdf-lib';
import { palette, type DocColors, type DocPalette } from './docColors';
import { themed, clean, dracoFonts, embedLogo, eyebrow, footers, gradientBand, logoChip, roundRect, wrap } from './pdfTheme';
import { supabase } from './supabase';
import { SCEN, calcEstimate, type Estimate } from './estimate';
import type { Project } from './pm';

export interface ProposalItem { desc: string; amount: number }
export interface ProposalData {
  to: string; re: string; scope: string; exclusions: string; assumptions: string; schedule: string; terms: string;
  signer: string; title: string; scenario: string;
}
export interface Proposal {
  id: string; org_id: string; project_id: string; estimate_id: string | null; number: string; proposal_date: string; validity_days: number;
  status: 'Draft' | 'Sent' | 'Accepted' | 'Declined' | 'Superseded'; items: ProposalItem[]; total: number; data: ProposalData;
  document_id: string | null; created_at: string; updated_at: string;
}
export const PROPOSAL_STATUS = ['Draft', 'Sent', 'Accepted', 'Declined', 'Superseded'] as const;
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0);

/** Black Bull newProposal(): lines by division (each carrying its share of markups) plus general
 *  conditions, or base bid + alternates when there are alternates or the job is federal. */
export function draftFromEstimate(e: Estimate, p: Project, existing: number, signer: string) {
  const c = calcEstimate(e), sk = e.scenario || 'base', s = c.sel, meta: any = e.meta ?? {};
  const share = c.field ? s.bid / c.field : 1;
  const items: ProposalItem[] = [];
  if (c.alternates.length || p.project_type === 'Federal') {
    items.push({ desc: 'Base bid — ' + (meta.title || p.name), amount: s.bid });
    c.alternates.forEach((a: any) => items.push({ desc: `${a.clin} — ${a.desc}`, amount: -a.credit }));
  } else {
    for (const d of e.divisions) { const x = c.byDiv[d.div]; if (x) items.push({ desc: `Div ${d.div} ${d.name}`, amount: Math.round(x.total * share) }); }
    items.push({ desc: 'General conditions', amount: Math.round(c.gcTotal * share) });
    const diff = s.bid - sum(items, (i) => i.amount); if (diff) items[items.length - 1].amount += diff;
  }
  const A = (t: string) => (e.assumptions ?? []).filter((a: any) => a.type === t).map((a: any) => `• ${a.topic}: ${a.text}`).join('\n');
  const pk: any[] = e.packages ?? [];
  const data: ProposalData = {
    to: [p.client, p.details?.ownerPM].filter(Boolean).join('\n'),
    re: `${meta.title || p.name}${p.details?.solicitation ? ' — ' + p.details.solicitation : ''}`,
    scope: (pk.length ? pk.map((k) => `${k.name}: ${k.incl ?? ''}`).join('\n') : '') || p.details?.description || '',
    exclusions: A('Exclusion'), assumptions: [A('Assumption'), A('Clarification')].filter(Boolean).join('\n'),
    schedule: `${e.gc?.durationDays ?? ''} calendar days from notice to proceed.`, terms: '', signer: p.details?.pm || signer, title: '',
    scenario: SCEN.find((x) => x[0] === sk)?.[1] ?? 'Base Case',
  };
  return { number: String(existing + 1).padStart(2, '0'), proposal_date: new Date().toISOString().slice(0, 10), validity_days: 60, status: 'Draft' as const, items, total: s.bid, data };
}

const money = (n: number) => (n < 0 ? '−' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const today = () => new Date().toISOString().slice(0, 10);
const fdate = (d: string) => new Date((d || today()).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const addDays = (d: string, n: number) => { const x = new Date((d || today()).slice(0, 10) + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

export async function loadLetterhead(orgId: string) {
  const { data: org } = await supabase.from('organizations').select('name, logo_path, doc_colors').eq('id', orgId).single();
  let logo: ArrayBuffer | null = null, logoMime: string | null = null;
  if (org?.logo_path) { const d = await supabase.storage.from('branding').download(org.logo_path); if (d.data) { logo = await d.data.arrayBuffer(); logoMime = d.data.type; } }
  return { orgName: (org?.name as string) ?? '', logo, logoMime, colors: palette(org?.doc_colors as DocColors | null) };
}

/** Black Bull printProposal(), as a PDF in Draco's look (fonts, navy band, indigo accents, card panels). */
export async function proposalPdf(pr: Proposal, p: Project, lh: { orgName: string; logo: ArrayBuffer | null; logoMime: string | null; colors?: DocPalette }) {
  const C = themed(lh.colors ?? null);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Proposal ${pr.number} - ${p.name}`); pdf.setProducer('Draco Industrial Software'); pdf.setAuthor(lh.orgName); pdf.setCreator('Draco');
  const f = await dracoFonts(pdf);
  const logo = await embedLogo(pdf, lh.logo, lh.logoMime);
  const W = 612, H = 792, M = 48, CW = W - 2 * M, BOTTOM = 62;
  const org = lh.orgName || 'Proposal';
  let page: PDFPage = pdf.addPage([W, H]);
  let y = H;

  // ---- first-page header band
  const BAND = 104;
  gradientBand(page, 0, H - BAND, W, BAND, C.navyTop, C.navyBottom);
  let x = M;
  if (logo) x += logoChip(page, logo, M, H - 26) + 14;
  page.drawText(clean(org), { x, y: H - 46, size: 15, font: f.head, color: C.white });
  eyebrow(page, [p.number, p.client].filter(Boolean).join('  ·  ') || 'Proposal', x, H - 62, f, C.onDarkLabel);
  const t1 = 'Proposal';
  page.drawText(t1, { x: W - M - f.headBold.widthOfTextAtSize(t1, 24), y: H - 50, size: 24, font: f.headBold, color: C.white });
  const t2 = `No. ${pr.number}  ·  ${fdate(pr.proposal_date)}`;
  page.drawText(t2, { x: W - M - f.body.widthOfTextAtSize(t2, 9.5), y: H - 66, size: 9.5, font: f.body, color: C.onDark });
  y = H - BAND - 22;

  // continuation pages get a slim band
  const newPage = () => {
    page = pdf.addPage([W, H]);
    gradientBand(page, 0, H - 30, W, 30, C.navyTop, C.navyBottom);
    page.drawText(clean(org), { x: M, y: H - 19, size: 9.5, font: f.head, color: C.white });
    const r = `Proposal ${pr.number}`;
    page.drawText(r, { x: W - M - f.semi.widthOfTextAtSize(r, 9), y: H - 19, size: 9, font: f.semi, color: C.onDark });
    y = H - 30 - 26;
  };
  const need = (h: number) => { if (y - h < BOTTOM) newPage(); };

  // ---- To / Re / Project / Location card
  const half = (CW - 32) / 2;
  const cell = (label: string, value: string) => ({ label, lines: wrap(value || '—', f.body, 9.5, half) });
  const cells = [cell('To', pr.data.to), cell('Re', pr.data.re), cell('Project', `${p.number ?? ''} ${p.name}`.trim()), cell('Location', p.location ?? '')];
  const rowH = (a: { lines: string[] }, b: { lines: string[] }) => 14 + Math.max(a.lines.length, b.lines.length) * 12.5 + 8;
  const h1 = rowH(cells[0], cells[1]), h2 = rowH(cells[2], cells[3]), cardH = h1 + h2 + 12;
  roundRect(page, M, y - cardH, CW, cardH, 10, { fill: C.panel, stroke: C.panelEdge });
  const drawCell = (c: { label: string; lines: string[] }, cx: number, cy: number) => {
    eyebrow(page, c.label, cx, cy, f);
    c.lines.forEach((ln, i) => page.drawText(ln, { x: cx, y: cy - 13 - i * 12.5, size: 9.5, font: f.body, color: C.ink }));
  };
  let cy = y - 18;
  drawCell(cells[0], M + 16, cy); drawCell(cells[1], M + 16 + half + 16, cy); cy -= h1;
  drawCell(cells[2], M + 16, cy); drawCell(cells[3], M + 16 + half + 16, cy);
  y -= cardH + 16;

  // ---- KPI tiles, like the app's
  const total = sum(pr.items, (i) => Number(i.amount) || 0);
  const tiles: [string, string, string][] = [
    ['Total proposal price', money(total), pr.items.length > 1 ? `${pr.items.length} lines` : ''],
    ['Valid through', fdate(addDays(pr.proposal_date, pr.validity_days)), `${pr.validity_days} days from the proposal date`],
    ['Pricing', pr.data.scenario || 'Base Case', pr.status],
  ];
  const tw = (CW - 24) / 3, th = 62;
  tiles.forEach(([lab, val, sub], i) => {
    const tx = M + i * (tw + 12);
    roundRect(page, tx, y - th, tw, th, 10, { fill: C.white, stroke: C.line });
    eyebrow(page, lab, tx + 14, y - 18, f);
    const vs = i === 0 ? 17 : 12.5;
    page.drawText(clean(val), { x: tx + 14, y: y - 18 - vs - 4, size: vs, font: i === 0 ? f.headBold : f.head, color: i === 0 ? C.primary : C.ink });
    if (sub) page.drawText(clean(sub), { x: tx + 14, y: y - th + 10, size: 7.5, font: f.body, color: C.muted });
  });
  y -= th + 18;

  // ---- text helpers
  const para = (t: string, size = 9.8) => { for (const ln of wrap(t, f.body, size, CW)) { need(size + 5); page.drawText(ln, { x: M, y, size, font: f.body, color: C.text }); y -= size + 5; } };
  const section = (t: string) => {
    need(40); y -= 8;
    page.drawRectangle({ x: M, y: y - 2, width: 3, height: 13, color: C.primary });
    page.drawText(clean(t), { x: M + 10, y, size: 12, font: f.head, color: C.ink });
    y -= 20;
  };

  para(`${lh.orgName ? `${lh.orgName} is` : 'We are'} pleased to submit the following proposal for the work described below, in accordance with the referenced documents.`);

  // ---- price schedule, styled like the app's tables
  section('Price schedule');
  const COLA = M + 12, COLB = M + 46, AMT_R = W - M - 12, DESC_W = CW - 46 - 130;
  need(26);
  roundRect(page, M, y - 8, CW, 22, 6, { fill: C.headRow });
  eyebrow(page, 'Item', COLA, y - 1, f); eyebrow(page, 'Description', COLB, y - 1, f);
  const ah = 'AMOUNT'; let aw = 0; for (const ch of ah) aw += f.semi.widthOfTextAtSize(ch, 7.2) + 0.7;
  eyebrow(page, 'Amount', AMT_R - aw, y - 1, f);
  y -= 26;
  pr.items.forEach((it, i) => {
    const dl = wrap(it.desc || '—', f.body, 9.5, DESC_W), rh = dl.length * 12.5 + 8;
    need(rh + 4);
    page.drawText(String(i + 1), { x: COLA, y, size: 9.5, font: f.semi, color: C.muted });
    dl.forEach((ln, j) => page.drawText(ln, { x: COLB, y: y - j * 12.5, size: 9.5, font: f.body, color: C.ink }));
    const amt = Number(it.amount) || 0, m = money(amt);
    page.drawText(m, { x: AMT_R - f.semi.widthOfTextAtSize(m, 9.5), y, size: 9.5, font: f.semi, color: amt < 0 ? C.bad : C.ink });
    y -= rh - 4;
    page.drawLine({ start: { x: M, y: y + 7 }, end: { x: W - M, y: y + 7 }, thickness: 0.5, color: C.line });
    y -= 8;
  });
  need(34);
  roundRect(page, M, y - 14, CW, 28, 8, { fill: C.panel, stroke: C.panelEdge });
  page.drawText(pr.items.some((i) => Number(i.amount) < 0) ? 'Total (base + alternates listed)' : 'Total', { x: COLB, y: y - 4, size: 10.5, font: f.head, color: C.ink });
  const tm = money(total);
  page.drawText(tm, { x: AMT_R - f.headBold.widthOfTextAtSize(tm, 12), y: y - 5, size: 12, font: f.headBold, color: C.primary });
  y -= 34;

  if (pr.data.scope) { section('Scope of work'); para(pr.data.scope); }
  if (pr.data.exclusions) { section('Exclusions'); para(pr.data.exclusions); }
  if (pr.data.assumptions) { section('Assumptions & clarifications'); para(pr.data.assumptions); }
  if (pr.data.schedule) { section('Schedule'); para(pr.data.schedule); }
  if (pr.data.terms) { section('Payment terms'); para(pr.data.terms); }
  need(180); section('Validity');
  para(`This proposal is valid for ${pr.validity_days} days from the date above (through ${fdate(addDays(pr.proposal_date, pr.validity_days))}).`);

  // ---- signatures, as two cards
  need(112); y -= 10;
  const sw = (CW - 16) / 2, sh = 92;
  const sig = (sx: number, label: string, l1: string, l2: string) => {
    roundRect(page, sx, y - sh, sw, sh, 10, { fill: C.white, stroke: C.line });
    eyebrow(page, label, sx + 14, y - 18, f);
    page.drawLine({ start: { x: sx + 14, y: y - 54 }, end: { x: sx + sw - 14, y: y - 54 }, thickness: 0.8, color: C.lineStrong });
    page.drawText(clean(l1), { x: sx + 14, y: y - 68, size: 9.5, font: f.semi, color: C.ink });
    page.drawText(clean(l2), { x: sx + 14, y: y - 81, size: 8.5, font: f.body, color: C.muted });
  };
  sig(M, `Submitted by`, `${pr.data.signer || ''}${pr.data.title ? ', ' + pr.data.title : ''}`, lh.orgName);
  sig(M + sw + 16, 'Accepted by', 'Name, title and date', [p.client].filter(Boolean).join(''));
  y -= sh;

  footers(pdf, f, `${org}  ·  Proposal ${pr.number}  ·  ${p.number ?? ''} ${p.name}`.trim(), M);
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
