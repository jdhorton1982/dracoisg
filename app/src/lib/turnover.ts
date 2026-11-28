// Turnover books. A book is a project's chosen sections in order; compiling it
// pulls the project's own records into one PDF: cover, index (clickable), a
// divider per section, QC record tables with their attachments, locked forms,
// documents and lab results, an open-items page, bookmarks and page numbers.
// The finished book is saved as a revision in the project's Documents.

import { PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, type PDFPage, type PDFRef } from 'pdf-lib';
import { supabase } from './supabase';
import { downloadRevision, uploadRevision, type Revision } from './docs';
import { QC_MODULES, display, formCols, recordTitle, tableCols, type QcConfig, type QcFile, type QcRecord, type QcTab } from './qc';
import { loadLetterhead } from './proposal';
import { asPhotos } from './photos';
import { drawPhotos, type Ctx } from './recordPdf';
import { clean, dracoFonts, embedLogo, eyebrow, gradientBand, logoChip, roundRect, themed, wrap } from './pdfTheme';

export type SectionKind = 'qc' | 'forms' | 'documents';
export interface Section {
  id: string; title: string; kind: SectionKind; include?: boolean;
  /** qc: one module's record tabs (and the files attached to those records). */
  module?: string; tabs?: string[]; attachments?: boolean;
  /** forms: locked, signed forms filled under these modules (any module when empty). */
  modules?: string[];
  /** documents: current revisions of these document types, in these statuses. */
  docTypes?: string[]; statuses?: string[]; docModules?: string[];
}
export interface BookOptions { openItems?: boolean; dividers?: boolean }
export interface Book {
  id: string; org_id: string; project_id: string; module_key: string | null; name: string; subtitle: string | null;
  sections: Section[]; options: BookOptions; status: 'Draft' | 'Compiled' | 'Issued'; document_id: string | null;
  compiled_at: string | null; page_count: number | null; open_items: number | null; created_at: string; updated_at: string;
}

export const DOC_TYPE_LABEL: Record<string, string> = { drawing: 'Drawings', specification: 'Specifications', procedure: 'Procedures', form: 'Forms',
  report: 'Reports / lab results', submittal: 'Submittals', certificate: 'Certificates', correspondence: 'Correspondence', photo: 'Photos', template: 'Templates', other: 'Other' };
export const BOOK_STATUSES = ['approved', 'issued', 'as_built'];
export const OPEN_TABS = new Set(['ncrs', 'punchList', 'auditorPunch', 'observations', 'cxIssues', 'warranty']);
export const CLOSED = /^(closed|complete|completed|resolved|accepted|void|n\/?a|all complete)/i;
export const newSectionId = () => Math.random().toString(36).slice(2, 10);
export const BOOK_PREFIX = 'TOB-';

/** The standard layout for a QC module: its own sidebar groups, in order, between drawings and certificates. */
export function defaultSections(moduleKey: string | null, cfg: QcConfig | null): Section[] {
  const out: Section[] = [
    { id: newSectionId(), title: 'Drawings', kind: 'documents', docTypes: ['drawing'], statuses: BOOK_STATUSES },
    { id: newSectionId(), title: 'Specifications & procedures', kind: 'documents', docTypes: ['specification', 'procedure'], statuses: BOOK_STATUSES },
  ];
  if (moduleKey && cfg) {
    const nested = cfg.NESTED_TABS ?? {};
    for (const g of cfg.TAB_GROUPS) {
      const tabs = g.tabs.flatMap((k) => [k, ...(nested[k] ?? [])])
        .filter((k) => cfg.MODULE_CONFIG[k] && !['contracts', 'subcontracts'].includes(k));
      if (tabs.length) out.push({ id: newSectionId(), title: g.label, kind: 'qc', module: moduleKey, tabs, attachments: true });
    }
  }
  out.push({ id: newSectionId(), title: 'Inspection & test forms', kind: 'forms', modules: moduleKey ? [moduleKey] : [] });
  out.push({ id: newSectionId(), title: 'Certificates & lab reports', kind: 'documents', docTypes: ['certificate', 'report'], statuses: BOOK_STATUSES });
  return out;
}

// ------------------------------------------------------------------ gather
interface FormRow { id: string; module_key: string | null; template_name: string; number: string; status: string; result: string | null;
  record_date: string; document_id: string | null }
interface DocRow { id: string; title: string; doc_number: string | null; doc_type: string; status: string; module_key: string | null;
  current_revision_id: string | null; rev?: Revision }
export interface OpenItem { section: string; item: string; why: string }
export interface Gathered {
  sections: { s: Section; qc?: { tab: string; t: QcTab; rows: QcRecord[] }[]; forms?: FormRow[]; docs?: DocRow[]; count: number; files: number }[];
  open: OpenItem[]; configs: Record<string, QcConfig>;
}

export async function gather(book: Pick<Book, 'project_id' | 'org_id' | 'sections' | 'document_id'>): Promise<Gathered> {
  const secs = book.sections.filter((s) => s.include !== false);
  const qcMods = [...new Set(secs.filter((s) => s.kind === 'qc' && s.module).map((s) => s.module!))];
  const configs: Record<string, QcConfig> = {};
  await Promise.all(qcMods.map(async (m) => { if (QC_MODULES[m]) configs[m] = await QC_MODULES[m].load(); }));
  const [qc, fr, dc] = await Promise.all([
    qcMods.length ? supabase.from('qc_records').select('*').eq('project_id', book.project_id).in('module', qcMods).order('created_at') : Promise.resolve({ data: [] }),
    secs.some((s) => s.kind === 'forms')
      ? supabase.from('form_records').select('id,module_key,template_name,number,status,result,record_date,document_id').eq('project_id', book.project_id).order('template_name').order('number')
      : Promise.resolve({ data: [] }),
    secs.some((s) => s.kind === 'documents')
      ? supabase.from('documents').select('id,title,doc_number,doc_type,status,module_key,current_revision_id').eq('project_id', book.project_id).order('doc_number').order('title')
      : Promise.resolve({ data: [] }),
  ]);
  const recs = (qc.data ?? []) as QcRecord[];
  const forms = (fr.data ?? []) as FormRow[];
  const docs = ((dc.data ?? []) as DocRow[]).filter((d) => d.id !== book.document_id && !(d.doc_number ?? '').startsWith(BOOK_PREFIX));
  const revIds = docs.map((d) => d.current_revision_id).filter(Boolean) as string[];
  const revs = new Map<string, Revision>();
  for (let i = 0; i < revIds.length; i += 200) {
    const { data } = await supabase.from('document_revisions').select('*').in('id', revIds.slice(i, i + 200));
    for (const r of (data ?? []) as Revision[]) revs.set(r.id, r);
  }
  docs.forEach((d) => { if (d.current_revision_id) d.rev = revs.get(d.current_revision_id); });

  const open: OpenItem[] = [];
  const out: Gathered['sections'] = [];
  for (const s of secs) {
    if (s.kind === 'qc') {
      const cfg = s.module ? configs[s.module] : undefined;
      const tabs = (s.tabs ?? []).filter((k) => cfg?.MODULE_CONFIG[k]).map((k) => ({
        tab: k, t: cfg!.MODULE_CONFIG[k]!, rows: recs.filter((r) => r.module === s.module && r.tab === k) }));
      let files = 0;
      for (const x of tabs) {
        const fileCols = x.t.cols.filter((c) => c.type === 'file');
        for (const r of x.rows) {
          for (const c of fileCols) files += filesOf(r.data[c.key]).length;
          files += asPhotos(r.data._photos).length;
          if (OPEN_TABS.has(x.tab)) {
            const st = String(r.data.status ?? '');
            if (!CLOSED.test(st)) open.push({ section: s.title, item: `${x.t.label} ${recordTitle(x.t, r)}`, why: st ? `Status: ${st}` : 'No status' });
          }
        }
      }
      if (!tabs.some((x) => x.rows.length)) open.push({ section: s.title, item: tabs.length ? tabs.map((x) => x.t.label).join(', ') : 'No record tabs picked', why: 'Nothing recorded yet' });
      out.push({ s, qc: tabs, count: tabs.reduce((n, x) => n + x.rows.length, 0), files: s.attachments === false ? 0 : files });
    } else if (s.kind === 'forms') {
      const mine = forms.filter((f) => !s.modules?.length || (f.module_key && s.modules.includes(f.module_key)));
      const locked = mine.filter((f) => f.status === 'locked' && f.document_id);
      for (const f of mine) {
        if (f.status === 'draft' || f.status === 'submitted') open.push({ section: s.title, item: `${f.template_name} ${f.number}`, why: f.status === 'draft' ? 'Not signed' : 'Waiting for sign-off' });
        else if (f.status === 'locked' && f.result === 'fail') open.push({ section: s.title, item: `${f.template_name} ${f.number}`, why: 'Signed with a failed result' });
      }
      if (!locked.length) open.push({ section: s.title, item: 'Signed forms', why: 'None signed yet' });
      out.push({ s, forms: locked, count: locked.length, files: locked.length });
    } else {
      const types = s.docTypes ?? [], sts = s.statuses?.length ? s.statuses : BOOK_STATUSES;
      const mine = docs.filter((d) => (!types.length || types.includes(d.doc_type)) && (!s.docModules?.length || (d.module_key && s.docModules.includes(d.module_key))));
      const ok = mine.filter((d) => sts.includes(d.status) && d.rev);
      for (const d of mine) if (!ok.includes(d) && d.status !== 'void' && d.status !== 'superseded')
        open.push({ section: s.title, item: d.doc_number ? `${d.doc_number} ${d.title}` : d.title, why: d.rev ? `Status: ${d.status.replace('_', ' ')}` : 'No file uploaded' });
      out.push({ s, docs: ok, count: ok.length, files: ok.length });
    }
  }
  return { sections: out, open, configs };
}

const filesOf = (v: unknown): QcFile[] => (Array.isArray(v) ? v : v ? [v] : []).filter((x): x is QcFile => !!x && typeof x === 'object' && 'path' in x);

// ------------------------------------------------------------------ compile
const W = 612, H = 792, LW = 792, LH = 612, M = 46;
interface Entry { title: string; page: number; level: number; children: Entry[] }

export async function compileBook(book: Book, project: { number: string | null; name: string; client?: string | null },
  onStep: (msg: string) => void = () => {}) {
  onStep('Gathering records…');
  const g = await gather(book);
  const lh = await loadLetterhead(book.org_id);
  const C = themed(lh.colors);
  const pdf = await PDFDocument.create();
  pdf.setTitle(book.name); pdf.setAuthor(lh.orgName); pdf.setCreator('Draco'); pdf.setProducer('Draco');
  const f = await dracoFonts(pdf);
  const logo = await embedLogo(pdf, lh.logo, lh.logoMime);
  const projLabel = `${project.number ? `${project.number} · ` : ''}${project.name}`;
  const ours = new Set<PDFPage>();
  const entries: Entry[] = [];
  const skipped: OpenItem[] = [];
  const ctx: Ctx = { pdf, f, C, logo, org: lh.orgName, foot: book.name, ours };
  const opt = { openItems: book.options?.openItems !== false, dividers: book.options?.dividers !== false };

  const newPage = (land = false) => { const p = pdf.addPage(land ? [LW, LH] : [W, H]); ours.add(p); return p; };
  const header = (p: PDFPage, title: string, kicker: string) => {
    const w = p.getWidth(), h = p.getHeight();
    gradientBand(p, 0, h - 64, w, 64, C.navyTop, C.navyBottom);
    eyebrow(p, kicker, M, h - 26, f, C.onDarkLabel);
    p.drawText(clean(title), { x: M, y: h - 48, size: 15, font: f.headBold, color: C.white });
    const r = clean(lh.orgName); p.drawText(r, { x: w - M - f.semi.widthOfTextAtSize(r, 9), y: h - 30, size: 9, font: f.semi, color: C.onDark });
    return h - 88;
  };

  // ---- sections
  let si = 0;
  for (const sec of g.sections) {
    si++;
    onStep(`Section ${si} of ${g.sections.length}: ${sec.s.title}`);
    const entry: Entry = { title: `${si}. ${sec.s.title}`, page: pdf.getPageCount(), level: 0, children: [] };
    entries.push(entry);
    if (opt.dividers) {
      const p = newPage();
      gradientBand(p, 0, 0, W, H, C.navyTop, C.navyBottom);
      eyebrow(p, `Section ${si}`, M, H - 300, f, C.onDarkLabel, 9);
      let y = H - 336;
      for (const ln of wrap(sec.s.title, f.headBold, 30, W - 2 * M)) { p.drawText(ln, { x: M, y, size: 30, font: f.headBold, color: C.white }); y -= 36; }
      const what = sec.s.kind === 'qc' ? `${sec.count} record${sec.count === 1 ? '' : 's'}${sec.files ? ` · ${sec.files} attachment${sec.files === 1 ? '' : 's'}` : ''}`
        : sec.s.kind === 'forms' ? `${sec.count} signed form${sec.count === 1 ? '' : 's'}` : `${sec.count} document${sec.count === 1 ? '' : 's'}`;
      p.drawText(clean(what), { x: M, y: y - 6, size: 12, font: f.body, color: C.onDark });
      if (sec.qc) { // what each tab holds, so an empty tab is visible here rather than as a blank page
        let ly = y - 40;
        for (const x of sec.qc.slice(0, 28)) {
          p.drawText(clean(x.t.label), { x: M, y: ly, size: 9.5, font: f.body, color: x.rows.length ? C.white : C.onDarkLabel });
          const n = x.rows.length ? String(x.rows.length) : 'none recorded';
          p.drawText(n, { x: M + 260, y: ly, size: 9.5, font: x.rows.length ? f.semi : f.body, color: x.rows.length ? C.white : C.onDarkLabel });
          ly -= 15; if (ly < 110) break;
        }
      }
      p.drawText(clean(projLabel), { x: M, y: 70, size: 10, font: f.semi, color: C.onDark });
      p.drawText(clean(book.name), { x: M, y: 54, size: 9, font: f.body, color: C.onDarkLabel });
    }

    if (sec.qc) {
      for (const x of sec.qc) {
        if (!x.rows.length) continue; // listed on the divider and in open items; no blank table page
        entry.children.push({ title: `${x.t.label} (${x.rows.length})`, page: pdf.getPageCount(), level: 1, children: [] });
        drawQcTable(x.t, x.rows, `${si}. ${sec.s.title}`);
        if (sec.s.attachments !== false) {
          const fileCols = x.t.cols.filter((c) => c.type === 'file');
          for (const r of x.rows) for (const c of fileCols) for (const file of filesOf(r.data[c.key])) {
            const caption = `${x.t.label} · ${recordTitle(x.t, r)} · ${c.label} · ${file.name}`;
            const { data } = await supabase.storage.from('qc-files').download(file.path);
            if (!data) { skipped.push({ section: sec.s.title, item: caption, why: 'Attachment could not be downloaded' }); continue; }
            await addFile(await data.arrayBuffer(), file.type || data.type, file.name, caption, sec.s.title);
          }
          // Photos, record by record, two to a row with their captions
          for (const r of x.rows) {
            const photos = asPhotos(r.data._photos); if (!photos.length) continue;
            const title = `Photos: ${x.t.label} ${recordTitle(x.t, r)}`;
            let p = newPage(); let y = header(p, title, `${si}. ${sec.s.title}`);
            const cont = (): [PDFPage, number] => { p = newPage(); return [p, header(p, `${title} (continued)`, `${si}. ${sec.s.title}`)]; };
            [p, y] = await drawPhotos(ctx, photos, p, y, cont, (n) => skipped.push({ section: sec.s.title, item: `${title} · ${n}`, why: 'Photo could not be read' }));
          }
        }
      }
    }
    if (sec.forms) {
      for (const fr of sec.forms) {
        const { data: d } = await supabase.from('documents').select('current_revision_id').eq('id', fr.document_id!).maybeSingle();
        const { data: rev } = d?.current_revision_id ? await supabase.from('document_revisions').select('*').eq('id', d.current_revision_id).maybeSingle() : { data: null };
        const label = `${fr.template_name} ${fr.number}`;
        if (!rev) { skipped.push({ section: sec.s.title, item: label, why: 'Signed PDF not found' }); continue; }
        entry.children.push({ title: label, page: pdf.getPageCount(), level: 1, children: [] });
        await addFile(await downloadRevision(rev as Revision), (rev as Revision).mime_type, (rev as Revision).file_name, label, sec.s.title);
      }
    }
    if (sec.docs) {
      for (const d of sec.docs) {
        const label = `${d.doc_number ? `${d.doc_number} ` : ''}${d.title} · Rev ${d.rev!.revision}`;
        entry.children.push({ title: label, page: pdf.getPageCount(), level: 1, children: [] });
        try { await addFile(await downloadRevision(d.rev!), d.rev!.mime_type, d.rev!.file_name, label, sec.s.title); }
        catch { skipped.push({ section: sec.s.title, item: label, why: 'File could not be downloaded' }); }
      }
    }
    if (pdf.getPageCount() === entry.page) { // nothing at all in the section and no divider
      const p = newPage(); let y = header(p, sec.s.title, `Section ${si}`);
      p.drawText('No records in this section.', { x: M, y: y - 10, size: 11, font: f.body, color: C.muted });
    }
  }

  // ---- open items
  const open = [...g.open, ...skipped];
  if (opt.openItems) {
    entries.push({ title: 'Open items', page: pdf.getPageCount(), level: 0, children: [] });
    let p = newPage(); let y = header(p, 'Open items', 'Before turnover');
    if (!open.length) p.drawText('None. Every section is complete and signed.', { x: M, y: y - 10, size: 11, font: f.body, color: C.good });
    else {
      p.drawText(clean(`${open.length} item${open.length === 1 ? '' : 's'} to close before this book is final.`), { x: M, y, size: 10, font: f.body, color: C.text }); y -= 22;
      const cols = [{ k: 'section', w: 150 }, { k: 'item', w: 220 }, { k: 'why', w: W - 2 * M - 370 }] as const;
      const head = () => { roundRect(p, M, y - 6, W - 2 * M, 20, 4, { fill: C.headRow });
        let x = M + 6; for (const [i, c] of cols.entries()) { p.drawText(['Section', 'Item', 'Why it is open'][i]!, { x, y: y, size: 8, font: f.semi, color: C.muted }); x += c.w; } y -= 22; };
      head();
      for (const it of open) {
        const lines = cols.map((c) => wrap(it[c.k], f.body, 8.5, c.w - 10).slice(0, 3));
        const n = Math.max(...lines.map((l) => l.length));
        if (y - n * 11 - 10 < 60) { p = newPage(); y = header(p, 'Open items (continued)', 'Before turnover'); head(); }
        let x = M + 6;
        lines.forEach((ls, i) => { ls.forEach((ln, j) => p.drawText(ln, { x, y: y - j * 11, size: 8.5, font: i === 1 ? f.semi : f.body, color: C.ink })); x += cols[i]!.w; });
        const bottom = y - (n - 1) * 11 - 5; // rule under the row's last line, clear of the next row
        p.drawLine({ start: { x: M, y: bottom }, end: { x: W - M, y: bottom }, thickness: 0.4, color: C.line });
        y = bottom - 12;
      }
    }
  }

  // ---- cover and index, put in front
  const flat: Entry[] = entries.flatMap((e) => [e, ...e.children]);
  const perIndexPage = 40;
  const indexPages = Math.max(1, Math.ceil(flat.length / perIndexPage));
  const front = 1 + indexPages;
  const cover = pdf.insertPage(0, [W, H]); ours.add(cover);
  const idx: PDFPage[] = [];
  for (let i = 0; i < indexPages; i++) { const p = pdf.insertPage(1 + i, [W, H]); ours.add(p); idx.push(p); }
  const pages = pdf.getPages();
  const total = pages.length;
  const pageOf = (e: Entry) => e.page + front; // 0-based index in the final document

  // cover
  gradientBand(cover, 0, H - 330, W, 330, C.navyTop, C.navyBottom);
  if (logo) logoChip(cover, logo, M, H - 40, 150, 44);
  eyebrow(cover, 'Turnover book', M, H - 160, f, C.onDarkLabel, 9);
  let cy = H - 196;
  for (const ln of wrap(book.name, f.headBold, 28, W - 2 * M)) { cover.drawText(ln, { x: M, y: cy, size: 28, font: f.headBold, color: C.white }); cy -= 34; }
  if (book.subtitle) cover.drawText(clean(book.subtitle), { x: M, y: cy - 4, size: 12, font: f.body, color: C.onDark });
  const facts: [string, string][] = [['Project', projLabel], ['Prepared by', lh.orgName], ['Compiled', new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })],
    ['Sections', String(g.sections.length)], ['Pages', String(total)], ['Open items', open.length ? String(open.length) : 'None']];
  if (project.client) facts.splice(1, 0, ['Client', project.client]);
  let fy = H - 380;
  roundRect(cover, M, fy - facts.length * 26 - 14, W - 2 * M, facts.length * 26 + 24, 10, { fill: C.panel, stroke: C.panelEdge });
  for (const [k, v] of facts) {
    eyebrow(cover, k, M + 18, fy - 8, f, C.muted);
    cover.drawText(clean(v).slice(0, 80), { x: M + 140, y: fy - 9, size: 11, font: f.semi, color: k === 'Open items' && open.length ? C.bad : C.ink });
    fy -= 26;
  }
  cover.drawText(clean(`${lh.orgName} · Prepared in Draco`), { x: M, y: 50, size: 8, font: f.body, color: C.faint });

  // index with clickable lines
  flat.forEach((e, i) => {
    const p = idx[Math.floor(i / perIndexPage)]!;
    if (i % perIndexPage === 0) { const y0 = header(p, i ? 'Contents (continued)' : 'Contents', book.name); (p as unknown as { _y: number })._y = y0; }
    const y = (p as unknown as { _y: number })._y;
    const x = M + (e.level ? 18 : 0), font = e.level ? f.body : f.semi, size = e.level ? 9 : 10.5;
    const label = clean(e.title); const num = String(pageOf(e) + 1);
    const maxW = W - 2 * M - (x - M) - 40;
    let t = label; while (font.widthOfTextAtSize(t, size) > maxW && t.length > 4) t = t.slice(0, -2);
    if (t !== label) t = t.slice(0, -1) + '…';
    p.drawText(t, { x, y, size, font, color: e.level ? C.text : C.ink });
    p.drawText(num, { x: W - M - font.widthOfTextAtSize(num, size), y, size, font, color: C.muted });
    link(p, [M, y - 3, W - M, y + size], pages[pageOf(e)]!.ref);
    (p as unknown as { _y: number })._y = y - (flat[i + 1]?.level ? 14 : 20);
  });

  // footers on every page after the cover
  pages.forEach((p, i) => {
    if (i === 0) return;
    const w = p.getWidth();
    const r = `Page ${i + 1} of ${total}`;
    if (ours.has(p)) {
      p.drawLine({ start: { x: M, y: 36 }, end: { x: w - M, y: 36 }, thickness: 0.5, color: C.line });
      p.drawText(clean(`${book.name} · ${projLabel}`).slice(0, 110), { x: M, y: 24, size: 7.5, font: f.body, color: C.muted });
      p.drawText(r, { x: w - M - f.body.widthOfTextAtSize(r, 7.5), y: 24, size: 7.5, font: f.body, color: C.faint });
    } else { // a signed form or a document: stamp the book page number in a small chip, clear of its own footer
      const tw = f.semi.widthOfTextAtSize(r, 7);
      roundRect(p, w - M - tw - 12, 6, tw + 12, 13, 3, { fill: C.white, stroke: C.line });
      p.drawText(r, { x: w - M - tw - 6, y: 10, size: 7, font: f.semi, color: C.muted });
    }
  });
  outline(entries.map((e) => ({ ...e, page: pageOf(e), children: e.children.map((c) => ({ ...c, page: pageOf(c) })) })));

  onStep('Saving the PDF…');
  const bytes = await pdf.save();
  return { bytes, pages: total, open, gathered: g };

  // ---------------------------------------------------------------- helpers
  function drawQcTable(t: QcTab, rows: QcRecord[], sectionTitle: string) {
    let cols = tableCols(t);
    if (cols.length < 2) cols = formCols(t).filter((c) => c.type !== 'linkPicker').slice(0, 8);
    cols = cols.filter((c) => c.type !== 'file').slice(0, 10);
    const land = cols.length > 6;
    let p = newPage(land); const pw = p.getWidth();
    let y = header(p, t.label, sectionTitle);
    const avail = pw - 2 * M;
    const weight = cols.map((c) => Math.min(3, Math.max(1, c.label.length / 10 + (c.type === 'textarea' ? 1.5 : 0))));
    const sum = weight.reduce((a, b) => a + b, 0);
    const widths = weight.map((w) => (w / sum) * avail);
    p.drawText(clean(`${rows.length} record${rows.length === 1 ? '' : 's'}`), { x: M, y, size: 9, font: f.body, color: C.muted }); y -= 18;
    const headRow = () => {
      const hl = cols.map((c, i) => wrap(c.label.toUpperCase(), f.semi, 6.8, widths[i]! - 8).slice(0, 2));
      const hh = Math.max(...hl.map((l) => l.length)) * 8.5 + 8;
      roundRect(p, M, y - hh + 10, avail, hh, 4, { fill: C.headRow });
      let x = M + 4; hl.forEach((ls, i) => { ls.forEach((ln, j) => p.drawText(ln, { x, y: y - j * 8.5, size: 6.8, font: f.semi, color: C.muted })); x += widths[i]!; });
      y -= hh + 2;
    };
    if (!rows.length) { p.drawText('No records.', { x: M, y: y - 4, size: 10, font: f.body, color: C.muted }); return; }
    headRow();
    for (const r of rows) {
      const cells = cols.map((c, i) => wrap(display(c, r.data[c.key]), f.body, 8, widths[i]! - 8).slice(0, 4));
      const n = Math.max(1, ...cells.map((l) => l.length));
      if (y - n * 10 - 10 < 52) { p = newPage(land); y = header(p, `${t.label} (continued)`, sectionTitle); headRow(); }
      let x = M + 4;
      cells.forEach((ls, i) => { ls.forEach((ln, j) => p.drawText(ln, { x, y: y - j * 10, size: 8, font: i === 0 ? f.semi : f.body, color: C.ink })); x += widths[i]!; });
      const bottom = y - (n - 1) * 10 - 5;
      p.drawLine({ start: { x: M, y: bottom }, end: { x: M + avail, y: bottom }, thickness: 0.4, color: C.line });
      y = bottom - 11;
    }
  }

  async function addFile(buf: ArrayBuffer, mime: string, name: string, caption: string, section: string) {
    const low = name.toLowerCase();
    if (mime === 'application/pdf' || low.endsWith('.pdf')) {
      try {
        const src = await PDFDocument.load(buf, { ignoreEncryption: true });
        const copied = await pdf.copyPages(src, src.getPageIndices());
        copied.forEach((pg) => pdf.addPage(pg));
      } catch { skipped.push({ section, item: caption, why: 'PDF could not be read (damaged or protected)' }); }
      return;
    }
    if (/^image\/(png|jpe?g)$/.test(mime) || /\.(png|jpe?g)$/.test(low)) {
      try {
        const img = mime.includes('png') || low.endsWith('.png') ? await pdf.embedPng(buf) : await pdf.embedJpg(buf);
        const land = img.width > img.height;
        const p = newPage(land); const pw = p.getWidth(), ph = p.getHeight();
        const top = header(p, caption.split(' · ').slice(-1)[0] ?? name, caption.split(' · ').slice(0, -1).join(' · '));
        const s = Math.min((pw - 2 * M) / img.width, (top - 60) / img.height, 1.5);
        p.drawImage(img, { x: (pw - img.width * s) / 2, y: top - img.height * s - 4, width: img.width * s, height: img.height * s });
        void ph;
      } catch { skipped.push({ section, item: caption, why: 'Image could not be read' }); }
      return;
    }
    skipped.push({ section, item: caption, why: `Not a PDF or image (${name.split('.').pop() ?? 'file'}): attach a PDF copy` });
  }

  function link(p: PDFPage, rect: [number, number, number, number], dest: PDFRef) {
    const annot = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], Dest: [dest, 'XYZ', null, null, null] });
    p.node.addAnnot(pdf.context.register(annot));
  }

  function outline(items: Entry[]) {
    if (!items.length) return;
    const ctx = pdf.context;
    const root = ctx.nextRef();
    const build = (list: Entry[], parent: PDFRef): { first: PDFRef; last: PDFRef; count: number } => {
      const refs = list.map(() => ctx.nextRef());
      let count = 0;
      list.forEach((e, i) => {
        const d: Record<string, unknown> = { Title: PDFHexString.fromText(clean(e.title)), Parent: parent,
          Dest: ctx.obj([pages[e.page]!.ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]) };
        if (i > 0) d.Prev = refs[i - 1]; if (i < list.length - 1) d.Next = refs[i + 1];
        if (e.children.length) { const k = build(e.children, refs[i]!); d.First = k.first; d.Last = k.last; d.Count = PDFNumber.of(-k.count); }
        ctx.assign(refs[i]!, ctx.obj(d as never));
        count++;
      });
      return { first: refs[0]!, last: refs[refs.length - 1]!, count };
    };
    const top = build(items, root);
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: PDFNumber.of(top.count) }));
    pdf.catalog.set(PDFName.of('Outlines'), root);
    pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }
}

/** Compile, save as the next revision of the book's document, and record the result on the book. */
export async function compileAndSave(book: Book, project: { number: string | null; name: string; client?: string | null }, onStep?: (m: string) => void) {
  const r = await compileBook(book, project, onStep);
  const file = new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  const fileName = `${book.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'Turnover-Book'}.pdf`;
  let documentId = book.document_id, saveError: string | null = null;
  try {
    onStep?.('Saving to Documents…');
    const up = await uploadRevision({ orgId: book.org_id, projectId: book.project_id, documentId, file, fileName, title: book.name,
      docType: 'report', docNumber: documentId ? undefined : `${BOOK_PREFIX}${book.id.slice(0, 8).toUpperCase()}`, moduleKey: book.module_key ?? undefined,
      note: `Compiled: ${r.pages} pages, ${r.open.length} open item${r.open.length === 1 ? '' : 's'}` });
    documentId = up.document_id;
  } catch (e) { saveError = e instanceof Error ? e.message : String(e); }
  const { data: me } = await supabase.auth.getUser();
  const { data, error } = await supabase.from('turnover_books').update({ status: 'Compiled', document_id: documentId, compiled_at: new Date().toISOString(),
    compiled_by: me.user?.id ?? null, page_count: r.pages, open_items: r.open.length }).eq('id', book.id).select().single();
  if (error) throw error;
  return { ...r, book: data as Book, file, fileName, saveError };
}
