// Proposals, from Black Bull's estimate.js (newProposal / printProposal):
// drafted from an estimate's selected pricing scenario, edited, then printed
// as a PDF on the company letterhead and filed in the project's documents.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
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

const safe = (s: string) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/•/g, '-')
  .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
const money = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const fdate = (d: string) => new Date((d || new Date().toISOString().slice(0, 10)).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const addDays = (d: string, n: number) => { const x = new Date((d || new Date().toISOString().slice(0, 10)).slice(0, 10) + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const GREY = rgb(0.4, 0.4, 0.45), NAVY = rgb(0.09, 0.15, 0.31);

export async function loadLetterhead(orgId: string) {
  const { data: org } = await supabase.from('organizations').select('name, logo_path').eq('id', orgId).single();
  let logo: ArrayBuffer | null = null, logoMime: string | null = null;
  if (org?.logo_path) { const d = await supabase.storage.from('branding').download(org.logo_path); if (d.data) { logo = await d.data.arrayBuffer(); logoMime = d.data.type; } }
  return { orgName: (org?.name as string) ?? '', logo, logoMime };
}

/** Black Bull printProposal(), as a PDF. */
export async function proposalPdf(pr: Proposal, p: Project, lh: { orgName: string; logo: ArrayBuffer | null; logoMime: string | null }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Proposal ${pr.number} - ${p.name}`); pdf.setProducer('Draco Industrial Software'); pdf.setAuthor(lh.orgName);
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  if (lh.logo) try { logo = lh.logoMime?.includes('png') ? await pdf.embedPng(lh.logo) : await pdf.embedJpg(lh.logo); } catch { logo = null; }
  const W = 612, H = 792, M = 54, CW = W - 2 * M;
  let page: PDFPage = pdf.addPage([W, H]), y = H - M, pageNo = 1;
  const wrap = (t: string, f: PDFFont, size: number, max: number) => {
    const out: string[] = [];
    for (const para of safe(t).split('\n')) { let cur = ''; for (const w of para.split(' ')) { const tt = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(tt, size) > max && cur) { out.push(cur); cur = w; } else cur = tt; } out.push(cur); }
    return out;
  };
  const footer = () => page.drawText(safe(`${lh.orgName} - Proposal ${pr.number} - page ${pageNo}`), { x: M, y: 28, size: 7.5, font, color: GREY });
  const need = (h: number) => { if (y - h < 60) { footer(); page = pdf.addPage([W, H]); pageNo++; y = H - M; } };
  // Letterhead
  let x = M;
  if (logo) { const s = Math.min(150 / logo.width, 48 / logo.height); page.drawImage(logo, { x, y: y - logo.height * s, width: logo.width * s, height: logo.height * s }); x += logo.width * s + 14; }
  page.drawText(safe(lh.orgName), { x, y: y - 14, size: 13, font: bold, color: NAVY });
  const t1 = 'PROPOSAL', t2 = safe(`No. ${pr.number} - ${fdate(pr.proposal_date)}`);
  page.drawText(t1, { x: W - M - bold.widthOfTextAtSize(t1, 16), y: y - 14, size: 16, font: bold, color: NAVY });
  page.drawText(t2, { x: W - M - font.widthOfTextAtSize(t2, 9), y: y - 28, size: 9, font });
  y -= 58; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.4, color: NAVY }); y -= 18;
  // To / Re / Project / Location
  const kv = (k: string, v: string) => {
    const lines = wrap(v, font, 10, CW - 90); need(lines.length * 13 + 4);
    page.drawText(k, { x: M, y, size: 9, font: bold, color: GREY });
    lines.forEach((ln, i) => page.drawText(ln, { x: M + 90, y: y - i * 13, size: 10, font }));
    y -= lines.length * 13 + 4;
  };
  if (pr.data.to) kv('To', pr.data.to);
  if (pr.data.re) kv('Re', pr.data.re);
  kv('Project', `${p.number ?? ''} ${p.name}`.trim());
  if (p.location) kv('Location', p.location);
  y -= 6;
  const para = (t: string, size = 10, f = font) => { for (const ln of wrap(t, f, size, CW)) { need(size + 4); page.drawText(ln, { x: M, y, size, font: f }); y -= size + 4; } };
  const h4 = (t: string) => { need(30); y -= 6; page.drawText(safe(t), { x: M, y, size: 11, font: bold, color: NAVY }); y -= 16; };
  para(`${lh.orgName ? `${lh.orgName} is` : 'We are'} pleased to submit the following proposal for the work described below, in accordance with the referenced documents.`);
  // Price schedule
  h4('Price schedule');
  const row = (a: string, b: string, c: string, f = font, line = false) => {
    const dl = wrap(b, f, 10, CW - 150); need(dl.length * 13 + 6);
    page.drawText(a, { x: M + 4, y, size: 10, font: f });
    dl.forEach((ln, i) => page.drawText(ln, { x: M + 40, y: y - i * 13, size: 10, font: f }));
    page.drawText(c, { x: W - M - 4 - f.widthOfTextAtSize(c, 10), y, size: 10, font: f });
    y -= dl.length * 13 + 2;
    if (line) page.drawLine({ start: { x: M, y: y + 9 }, end: { x: W - M, y: y + 9 }, thickness: 0.4, color: rgb(0.8, 0.82, 0.86) });
    y -= 4;
  };
  need(20); page.drawRectangle({ x: M, y: y - 4, width: CW, height: 16, color: rgb(0.87, 0.89, 0.93) });
  row('Item', 'Description', 'Amount', bold);
  pr.items.forEach((it, i) => row(String(i + 1), it.desc, money(Number(it.amount) || 0), font, true));
  need(22); page.drawLine({ start: { x: M, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 1 });
  row('', 'Total', money(sum(pr.items, (i) => Number(i.amount) || 0)), bold);
  if (pr.data.scope) { h4('Scope of work'); para(pr.data.scope); }
  if (pr.data.exclusions) { h4('Exclusions'); para(pr.data.exclusions); }
  if (pr.data.assumptions) { h4('Assumptions & clarifications'); para(pr.data.assumptions); }
  if (pr.data.schedule) { h4('Schedule'); para(pr.data.schedule); }
  if (pr.data.terms) { h4('Payment terms'); para(pr.data.terms); }
  h4('Validity');
  para(`This proposal is valid for ${pr.validity_days} days from the date above (through ${fdate(addDays(pr.proposal_date, pr.validity_days))}).`);
  // Signatures
  need(90); y -= 40;
  const half = (CW - 30) / 2;
  page.drawLine({ start: { x: M, y }, end: { x: M + half, y }, thickness: 0.8 });
  page.drawLine({ start: { x: M + half + 30, y }, end: { x: W - M, y }, thickness: 0.8 });
  page.drawText(safe(`${pr.data.signer}${pr.data.title ? ', ' + pr.data.title : ''}`), { x: M, y: y - 13, size: 9.5, font });
  page.drawText(safe(lh.orgName), { x: M, y: y - 25, size: 9.5, font, color: GREY });
  page.drawText('Accepted by / date', { x: M + half + 30, y: y - 13, size: 9.5, font, color: GREY });
  footer();
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
