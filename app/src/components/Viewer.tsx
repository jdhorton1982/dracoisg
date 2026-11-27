import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { errorText, supabase } from '../lib/supabase';
import { downloadRevision, isImage, isPdf, nextRevisionLabel, uploadRevision, type Doc, type Markup, type MarkupData, type MarkupKind, type Pt, type Reply, type Revision } from '../lib/docs';
import { COLORS, FONTS, KIND_LABEL, SHAPES, STAMPS, SYMBOLS, bbox, dashArray, dist, fontCss, isoSnap, labelAt, labelOf, moved, nextWeld, norm, shape } from '../lib/markupGeom';
import { flatten, printPdf } from '../lib/flatten';
import { download } from '../lib/exports';
import { Modal } from './PmParts';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Tool = 'select' | 'pan' | MarkupKind | 'calibrate';
type Source = { kind: 'pdf'; pdf: PDFDocumentProxy; bytes: ArrayBuffer; mime: string } | { kind: 'img'; img: HTMLImageElement; bytes: ArrayBuffer; mime: string };
interface Ask { title: string; label: string; value?: string; multiline?: boolean; onOk: (v: string) => void; extra?: 'scale' }

const TOOLS: { t: Tool; label: string; key: string }[] = [
  { t: 'select', label: 'Select', key: 'v' }, { t: 'pan', label: 'Pan', key: 'h' }, { t: 'pen', label: 'Pen', key: 'p' },
  { t: 'highlight', label: 'Highlight', key: 'i' }, { t: 'text', label: 'Text', key: 't' }, { t: 'callout', label: 'Callout', key: 'q' },
  { t: 'cloud', label: 'Cloud', key: 'c' }, { t: 'arrow', label: 'Arrow', key: 'a' }, { t: 'line', label: 'Line', key: 'l' },
  { t: 'rect', label: 'Rectangle', key: 'r' }, { t: 'ellipse', label: 'Ellipse', key: 'e' }, { t: 'polygon', label: 'Polygon', key: 'g' },
  { t: 'measure_length', label: 'Length', key: 'm' }, { t: 'measure_area', label: 'Area', key: 'n' }, { t: 'calibrate', label: 'Set scale', key: 'k' },
  { t: 'stamp', label: 'Stamp', key: 's' }, { t: 'signature', label: 'Sign', key: 'x' }, { t: 'note', label: 'Note', key: 'o' },
  { t: 'shape', label: 'Shapes', key: 'f' }, { t: 'textbox', label: 'Text box', key: 'b' }, { t: 'dimension', label: 'Dimension', key: 'd' },
  { t: 'pipe', label: 'Pipe run', key: 'u' }, { t: 'symbol', label: 'Pipe symbol', key: 'y' }, { t: 'weld', label: 'Weld', key: 'w' },
];
const ISO_TOOLS: MarkupKind[] = ['pipe', 'symbol', 'weld'];
const TEXT_KINDS: MarkupKind[] = ['text', 'callout', 'textbox', 'shape', 'dimension', 'pipe', 'symbol', 'signature'];
const FILL_KINDS: MarkupKind[] = ['rect', 'ellipse', 'cloud', 'polygon', 'shape', 'textbox'];
const groups = <T extends { group: string }>(xs: T[]) => [...new Set(xs.map((x) => x.group))].map((g) => [g, xs.filter((x) => x.group === g)] as const);
interface Style { width: number; dash: 'solid' | 'dashed' | 'dotted'; fill: string | null; fillOpacity: number; font: 'Helvetica' | 'Times' | 'Courier'; size: number; bold: boolean; italic: boolean }
const today = () => new Date().toISOString().slice(0, 10);

async function openSource(r: Revision): Promise<Source> {
  const bytes = await downloadRevision(r);
  if (isPdf(r)) return { kind: 'pdf', pdf: await pdfjs.getDocument({ data: bytes.slice(0) }).promise, bytes, mime: 'application/pdf' };
  if (isImage(r)) {
    const url = URL.createObjectURL(new Blob([bytes], { type: r.mime_type }));
    const img = new Image(); img.src = url; await img.decode();
    return { kind: 'img', img, bytes, mime: r.mime_type };
  }
  throw new Error('This file type opens as a download. The viewer shows PDFs and images.');
}
async function pageSize(src: Source, n: number) {
  if (src.kind === 'img') return { w: src.img.naturalWidth, h: src.img.naturalHeight };
  const v = (await src.pdf.getPage(n)).getViewport({ scale: 1 }); return { w: v.width, h: v.height };
}
async function renderTo(src: Source, n: number, canvas: HTMLCanvasElement, scale: number) {
  const ctx = canvas.getContext('2d')!;
  if (src.kind === 'img') {
    canvas.width = Math.round(src.img.naturalWidth * scale); canvas.height = Math.round(src.img.naturalHeight * scale);
    ctx.drawImage(src.img, 0, 0, canvas.width, canvas.height); return;
  }
  const page = await src.pdf.getPage(n), vp = page.getViewport({ scale });
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
}

export function Viewer({ doc, revisions, startRevisionId, canWrite, canManage, userId, names, onClose, onRevised }: {
  doc: Doc; revisions: Revision[]; startRevisionId?: string | null; canWrite: boolean; canManage: boolean; userId: string;
  names: Map<string, string>; onClose: () => void; onRevised: () => void;
}) {
  const revs = useMemo(() => [...revisions].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at)), [revisions]);
  const [revId, setRevId] = useState(startRevisionId ?? doc.current_revision_id ?? revs[0]?.id);
  const rev = revs.find((r) => r.id === revId) ?? revs[0];
  const [src, setSrc] = useState<Source | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [page, setPage] = useState(1); const [pages, setPages] = useState(1);
  const [size, setSize] = useState({ w: 612, h: 792 });
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [scale, setScale] = useState(1);
  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState(COLORS[0]);
  const [stamp, setStamp] = useState(STAMPS[0]);
  const [st, setSt] = useState<Style>({ width: 2, dash: 'solid', fill: null, fillOpacity: 0.25, font: 'Helvetica', size: 12, bold: false, italic: false });
  const [shapeKey, setShapeKey] = useState('process'); const [symbolKey, setSymbolKey] = useState('valveGate');
  const [isoGrid, setIsoGrid] = useState(false); const [isoOn, setIsoOn] = useState(false);
  const [weldField, setWeldField] = useState(false); const [bendWelds, setBendWelds] = useState(true);
  const [marks, setMarks] = useState<Markup[]>([]);
  const [draft, setDraft] = useState<Pick<Markup, 'kind' | 'data'> | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [panel, setPanel] = useState<'markups' | 'revisions' | 'search'>('markups');
  const [filter, setFilter] = useState<'all' | 'open' | 'mine' | 'page'>('all');
  const [replies, setReplies] = useState<Record<string, Reply[]>>({});
  const [cmp, setCmp] = useState<{ id: string; mode: 'side' | 'overlay'; src: Source | null } | null>(null);
  const [search, setSearch] = useState(''); const [hits, setHits] = useState<{ page: number; count: number }[]>([]);
  const [hitRects, setHitRects] = useState<{ x: number; y: number; w: number; h: number }[]>([]);
  const [sending, setSending] = useState(false); const [busy, setBusy] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null); const cmpRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null); const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ start: Pt; orig?: MarkupData; pan?: { sl: number; st: number; cx: number; cy: number } } | null>(null);
  const calKey = rev ? `draco-cal:${rev.id}:${page}` : '';
  const cal = (() => { try { return JSON.parse(localStorage.getItem(calKey) ?? 'null') as { scale: number; unit: string } | null; } catch { return null; } })();

  // ---- load revision
  useEffect(() => {
    if (!rev) return;
    let live = true; setSrc(null); setErr(''); setPage(1);
    openSource(rev).then(async (s) => { if (!live) return; setSrc(s); setPages(s.kind === 'pdf' ? s.pdf.numPages : 1); })
      .catch((e) => live && setErr(errorText(e)));
    supabase.from('document_markups').select('*').eq('revision_id', rev.id).order('created_at').then(({ data }) => live && setMarks((data as Markup[]) ?? []));
    return () => { live = false; };
  }, [rev]);

  // ---- render page
  useEffect(() => {
    if (!src) return;
    let live = true;
    (async () => {
      const sz = await pageSize(src, page); if (!live) return; setSize(sz);
      const avail = (wrapRef.current?.clientWidth ?? 900) - 32;
      const sc = zoom === 'fit' ? Math.max(0.2, Math.min(4, avail / (cmp?.mode === 'side' ? 2 : 1) / sz.w)) : zoom;
      setScale(sc);
      const dpr = window.devicePixelRatio || 1;
      if (canvasRef.current) { await renderTo(src, page, canvasRef.current, sc * dpr); canvasRef.current.style.width = `${sz.w * sc}px`; canvasRef.current.style.height = `${sz.h * sc}px`; }
      if (cmp?.src && cmpRef.current && page <= (cmp.src.kind === 'pdf' ? cmp.src.pdf.numPages : 1)) {
        await renderTo(cmp.src, page, cmpRef.current, sc * dpr);
        cmpRef.current.style.width = `${sz.w * sc}px`; cmpRef.current.style.height = `${sz.h * sc}px`;
        if (cmp.mode === 'overlay' && canvasRef.current) overlay(cmpRef.current, canvasRef.current);
      }
    })().catch((e) => live && setErr(errorText(e)));
    return () => { live = false; };
  }, [src, page, zoom, cmp]);

  // Overlay compare: older revision in red, current in blue, unchanged in black.
  function overlay(oldC: HTMLCanvasElement, newC: HTMLCanvasElement) {
    const w = newC.width, h = newC.height;
    const o = oldC.getContext('2d')!.getImageData(0, 0, Math.min(w, oldC.width), Math.min(h, oldC.height));
    const nctx = newC.getContext('2d')!, n = nctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const j = (y * o.width + x) * 4;
      const ol = x < o.width && y < o.height ? (o.data[j] * 0.3 + o.data[j + 1] * 0.59 + o.data[j + 2] * 0.11) : 255;
      const nl = n.data[i] * 0.3 + n.data[i + 1] * 0.59 + n.data[i + 2] * 0.11;
      n.data[i] = nl; n.data[i + 1] = Math.min(ol, nl); n.data[i + 2] = ol;
    }
    nctx.putImageData(n, 0, 0);
  }

  // ---- search highlights on the current page
  useEffect(() => {
    setHitRects([]);
    if (!src || src.kind !== 'pdf' || !search.trim()) return;
    let live = true;
    (async () => {
      const pg = await src.pdf.getPage(page), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
      const q = search.toLowerCase(), rects: { x: number; y: number; w: number; h: number }[] = [];
      for (const it of tc.items as { str: string; transform: number[]; width: number; height: number }[]) {
        if (!it.str || !it.str.toLowerCase().includes(q)) continue;
        const [x1, y1] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
        const hgt = Math.abs(it.transform[3]) || it.height || 10;
        rects.push({ x: x1, y: y1 - hgt, w: it.width, h: hgt * 1.2 });
      }
      if (live) setHitRects(rects);
    })();
    return () => { live = false; };
  }, [src, page, search]);

  async function runSearch() {
    if (!src || src.kind !== 'pdf' || !search.trim()) { setHits([]); return; }
    const q = search.toLowerCase(), out: { page: number; count: number }[] = [];
    for (let i = 1; i <= src.pdf.numPages; i++) {
      const tc = await (await src.pdf.getPage(i)).getTextContent();
      const c = (tc.items as { str: string }[]).filter((t) => t.str?.toLowerCase().includes(q)).length;
      if (c) out.push({ page: i, count: c });
    }
    setHits(out); if (out[0]) setPage(out[0].page);
  }

  // ---- markup persistence
  async function save(kind: MarkupKind, data: MarkupData, comment?: string, zAt?: number) {
    if (!rev) return;
    const z = zAt ?? Math.max(0, ...marks.filter((m) => m.page === page).map((m) => m.data.z ?? 0)) + 1;
    const text = TEXT_KINDS.includes(kind) ? { font: st.font, bold: st.bold || undefined, italic: st.italic || undefined, size: data.size ?? st.size } : {};
    const fill = FILL_KINDS.includes(kind) && st.fill ? { fill: st.fill, fillOpacity: st.fillOpacity } : {};
    const dash = st.dash !== 'solid' && kind !== 'symbol' && kind !== 'weld' ? { dash: st.dash } : {};
    data = { ...data, ...text, ...fill, ...dash, z, ...(isoOn && ISO_TOOLS.includes(kind) ? { iso: true } : {}) };
    const { data: row, error } = await supabase.from('document_markups').insert({ revision_id: rev.id, org_id: rev.org_id, page, kind, data,
      color, comment: comment || null }).select('*').single();
    if (error) { setErr(errorText(error)); return; }
    setMarks((m) => [...m, row as Markup]); setSel((row as Markup).id);
  }
  async function update(id: string, patch: Partial<Markup>) {
    setMarks((m) => m.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from('document_markups').update(patch).eq('id', id);
    if (error) setErr(errorText(error));
  }
  async function remove(id: string) {
    const { error, count } = await supabase.from('document_markups').delete({ count: 'exact' }).eq('id', id);
    if (error || count === 0) { setErr(error ? errorText(error) : 'Only the author or a manager can delete this markup.'); return; }
    setMarks((m) => m.filter((x) => x.id !== id)); setSel(null);
  }
  const mine = (m: Markup) => m.author_id === userId;
  const editable = (m: Markup) => canWrite && (mine(m) || canManage);

  // ---- pointer handling (points in PDF units)
  const toPt = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * size.w, ((e.clientY - r.top) / r.height) * size.h];
  };
  const byZ = (a: Markup, b: Markup) => (a.data.z ?? 0) - (b.data.z ?? 0) || a.created_at.localeCompare(b.created_at);
  const hit = (p: Pt) => marks.filter((m) => m.page === page).sort(byZ).reverse().find((m) => (() => { const b = bbox(m); return p[0] >= b.x - 6 && p[0] <= b.x + b.w + 6 && p[1] >= b.y - 6 && p[1] <= b.y + b.h + 6; })());
  const sc = (d: MarkupData): MarkupData => (cal ? { ...d, scale: cal.scale, unit: cal.unit } : d);

  function down(e: RPointerEvent<SVGSVGElement>) {
    const p = toPt(e);
    if (tool === 'pan' || e.button === 1) {
      const w = wrapRef.current!; drag.current = { start: p, pan: { sl: w.scrollLeft, st: w.scrollTop, cx: e.clientX, cy: e.clientY } };
      (e.target as Element).setPointerCapture?.(e.pointerId); return;
    }
    if (tool === 'select') {
      const m = hit(p); setSel(m?.id ?? null);
      if (m && editable(m)) { drag.current = { start: p, orig: m.data }; (e.target as Element).setPointerCapture?.(e.pointerId); }
      return;
    }
    if (!canWrite) { setMsg('Your role on this project can view but not mark up.'); return; }
    if (tool === 'polygon' || tool === 'measure_area' || tool === 'pipe') {
      // Clicking back on the first point closes a polygon; a pipe run ends with a double-click or Enter.
      const pts = draft?.data.points;
      if (tool !== 'pipe' && pts && pts.length >= 4 && dist(p, pts[0]) < 10 / scale) { finishPoly(); return; }
      const q = pts && pts.length >= 2 && isoOn && tool === 'pipe' ? isoSnap(pts[pts.length - 2], p) : p;
      if (pts && draft) { const np = [...pts]; np[np.length - 1] = q; setDraft({ ...draft, data: { ...draft.data, points: [...np, q] } }); }
      else setDraft({ kind: tool, data: sc({ points: [p, p], width: tool === 'pipe' ? Math.max(st.width, 3) : st.width }) });
      return;
    }
    if (tool === 'weld') {
      // Snap to the nearest pipe vertex so weld markers land on the joint.
      let q = p, best = 12 / scale;
      for (const m of onPage) if (m.kind === 'pipe') for (const v of m.data.points ?? []) { const dd = dist(v, p); if (dd < best) { best = dd; q = v; } }
      save('weld', { x: q[0], y: q[1], label: nextWeld(marks), field: weldField || undefined }); return;
    }
    if (tool === 'text') { setAsk({ title: 'Text', label: 'Text', multiline: true, onOk: (v) => v && save('text', { x: p[0], y: p[1], text: v, size: 12 }) }); return; }
    if (tool === 'note') { setAsk({ title: 'Note', label: 'Comment', multiline: true, onOk: (v) => v && save('note', { x: p[0], y: p[1] }, v) }); return; }
    if (tool === 'stamp') { save('stamp', { x: p[0], y: p[1], label: stamp, by: names.get(userId) ?? '', date: today() }); return; }
    if (tool === 'signature') {
      setAsk({ title: 'Sign', label: 'Type your full name to sign', value: names.get(userId) ?? '', onOk: (v) => v && save('signature', { x: p[0], y: p[1], text: v, date: today(), size: 16 }) });
      return;
    }
    drag.current = { start: p }; (e.target as Element).setPointerCapture?.(e.pointerId);
    if (tool === 'pen' || tool === 'highlight') setDraft({ kind: tool, data: { points: [p], width: tool === 'highlight' ? 14 : st.width } });
    else if (tool === 'line' || tool === 'arrow' || tool === 'measure_length' || tool === 'calibrate') setDraft({ kind: tool === 'calibrate' ? 'measure_length' : tool, data: sc({ a: p, b: p, width: st.width }) });
    else if (tool === 'rect' || tool === 'ellipse' || tool === 'cloud' || tool === 'textbox') setDraft({ kind: tool, data: { x: p[0], y: p[1], w: 0, h: 0, width: st.width } });
    else if (tool === 'shape') setDraft({ kind: 'shape', data: { x: p[0], y: p[1], w: 0, h: 0, width: st.width, shape: shapeKey } });
    else if (tool === 'dimension') setDraft({ kind: 'dimension', data: sc({ a: p, b: p, width: Math.min(st.width, 1.5) }) });
    else if (tool === 'symbol') setDraft({ kind: 'symbol', data: { a: p, b: p, width: 1.5, symbol: symbolKey, iso: isoOn || undefined } });
    else if (tool === 'callout') setDraft({ kind: 'callout', data: { a: p, x: p[0], y: p[1], width: st.width } });
  }
  function move(e: RPointerEvent<SVGSVGElement>) {
    const p = toPt(e);
    if (drag.current?.pan) { const w = wrapRef.current!, d = drag.current.pan; w.scrollLeft = d.sl - (e.clientX - d.cx); w.scrollTop = d.st - (e.clientY - d.cy); return; }
    if (tool === 'select' && drag.current?.orig && sel) {
      const dx = p[0] - drag.current.start[0], dy = p[1] - drag.current.start[1];
      setMarks((ms) => ms.map((m) => (m.id === sel ? { ...m, data: moved(drag.current!.orig!, dx, dy) } : m))); return;
    }
    if (!draft) return;
    if ((tool === 'polygon' || tool === 'measure_area' || tool === 'pipe') && draft.data.points) {
      const pts = [...draft.data.points]; pts[pts.length - 1] = isoOn && tool === 'pipe' && pts.length >= 2 ? isoSnap(pts[pts.length - 2], p) : p; setDraft({ ...draft, data: { ...draft.data, points: pts } }); return;
    }
    if (!drag.current) return;
    if (draft.kind === 'pen' || draft.kind === 'highlight') setDraft({ ...draft, data: { ...draft.data, points: [...(draft.data.points ?? []), p] } });
    else if (draft.data.a && draft.kind !== 'callout') setDraft({ ...draft, data: { ...draft.data, b: isoOn || e.shiftKey ? isoSnap(draft.data.a, p) : p } });
    else if (draft.kind === 'callout') setDraft({ ...draft, data: { ...draft.data, x: p[0], y: p[1] } });
    else setDraft({ ...draft, data: { ...draft.data, w: p[0] - draft.data.x!, h: p[1] - draft.data.y! } });
  }
  function up() {
    const d = drag.current; drag.current = null;
    if (d?.pan) return;
    if (tool === 'select' && d?.orig && sel) { const m = marks.find((x) => x.id === sel); if (m) update(m.id, { data: m.data }); return; }
    if (!draft || tool === 'polygon' || tool === 'measure_area' || tool === 'pipe') return;
    let dr = draft; setDraft(null);
    // A plain click with the symbol tool drops a standard-size symbol.
    if (dr.kind === 'symbol' && dr.data.a && dr.data.b && dist(dr.data.a, dr.data.b) < 6) {
      const a = dr.data.a, b: Pt = isoOn ? [a[0] + 26 * Math.cos(Math.PI / 6), a[1] - 13] : [a[0] + 28, a[1]];
      dr = { ...dr, data: { ...dr.data, b } };
    }
    if (tool === 'calibrate' && dr.data.a && dr.data.b) {
      const pts = dist(dr.data.a, dr.data.b); if (pts < 5) return;
      setAsk({ title: 'Set scale', label: 'Real length of the line you drew (e.g. 10 ft, 3 m, 24 in)', extra: 'scale', onOk: (v) => {
        const m = v.trim().match(/^([\d.]+)\s*([a-zA-Z"']*)$/); if (!m) { setErr('Enter a number and a unit, like 10 ft.'); return; }
        localStorage.setItem(calKey, JSON.stringify({ scale: parseFloat(m[1]) / pts, unit: m[2] || 'ft' }));
        setMsg(`Scale set for page ${page}: ${m[1]} ${m[2] || 'ft'}. New measurements use it.`); setTool('measure_length');
      } });
      return;
    }
    const tiny = (dr.data.a && dr.data.b && dist(dr.data.a, dr.data.b) < 3) || (dr.data.w != null && Math.abs(dr.data.w) < 3 && Math.abs(dr.data.h!) < 3)
      || (dr.data.points && dr.data.points.length < 2);
    if (tiny) return;
    if (dr.kind === 'textbox') { setAsk({ title: 'Text box', label: 'Text', multiline: true, onOk: (v) => save('textbox', { ...dr.data, text: v }) }); return; }
    if (dr.kind === 'callout') { setAsk({ title: 'Callout', label: 'Callout text', multiline: true, onOk: (v) => v && save('callout', { ...dr.data, text: v, size: 11 }) }); return; }
    save(dr.kind, dr.data);
  }
  const finishPoly = useCallback(() => {
    if (!draft?.data.points) return;
    const pts = draft.data.points.slice(0, -1).filter((q, i, a) => i === 0 || dist(q, a[i - 1]) > 1); setDraft(null);
    if (draft.kind === 'pipe') {
      if (pts.length < 2) return;
      const z = Math.max(0, ...marks.filter((m) => m.page === page).map((m) => m.data.z ?? 0)) + 1;
      save('pipe', { ...draft.data, points: pts }, undefined, z).then(async () => {
        // IsoSketch habit: a butt weld at each bend, numbered on from the last weld.
        if (!bendWelds) return;
        let n = parseInt(nextWeld(marks).slice(2), 10), zz = z + 1;
        for (const v of pts.slice(1, -1)) await save('weld', { x: v[0], y: v[1], label: `W-${n++}` }, undefined, zz++);
      });
      return;
    }
    if (pts.length >= 3) save(draft.kind, { ...draft.data, points: pts });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, bendWelds, marks, st, isoOn]);

  // ---- keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
      if (e.key === 'Escape') { setDraft(null); setSel(null); }
      else if (e.key === 'Enter') finishPoly();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { const m = marks.find((x) => x.id === sel); if (m && (mine(m) || canManage)) remove(sel); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') setPage((p) => Math.min(pages, p + 1));
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') setPage((p) => Math.max(1, p - 1));
      else { const t = TOOLS.find((x) => x.key === e.key.toLowerCase()); if (t && !e.ctrlKey && !e.metaKey) setTool(t.t); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, marks, pages, finishPoly]);

  // ---- outputs
  const footer = `${doc.doc_number ? doc.doc_number + ' · ' : ''}${doc.title} · Rev ${rev?.revision} · printed ${today()} from Draco`;
  async function flat() { if (!src) throw new Error('Still loading.'); return flatten(src.bytes, src.mime, marks.filter((m) => m.status !== 'rejected'), footer); }
  async function doPrint() { setBusy('Preparing print…'); try { printPdf(await flat()); } catch (e) { setErr(errorText(e)); } setBusy(''); }
  async function doDownload() {
    setBusy('Building PDF…');
    try { const b = await flat(); const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); const a = document.createElement('a');
      a.href = url; a.download = `${(doc.doc_number || doc.title).replace(/[^\w.-]+/g, '_')}_rev${rev?.revision}_marked.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }
  async function doSaveRevision() {
    if (!rev) return;
    const label = nextRevisionLabel(revs[0]?.revision);
    setAsk({ title: 'Save markups as a new revision', label: 'New revision number or letter', value: label, onOk: async (v) => {
      if (!v.trim()) return;
      setBusy('Saving new revision…');
      try {
        const bytes = await flat();
        await uploadRevision({ orgId: doc.org_id, documentId: doc.id, file: new Blob([bytes], { type: 'application/pdf' }),
          fileName: `${(doc.doc_number || doc.title).replace(/[^\w.-]+/g, '_')}_rev${v.trim()}.pdf`, revision: v.trim(),
          note: `Markups from rev ${rev.revision} flattened in Draco Viewer` });
        setMsg(`Saved as revision ${v.trim()}.`); onRevised();
      } catch (e) { setErr(errorText(e)); }
      setBusy('');
    } });
  }

  // ---- compare
  async function startCompare(id: string, mode: 'side' | 'overlay') {
    const r = revs.find((x) => x.id === id); if (!r) return;
    setBusy('Opening revision…');
    try { setCmp({ id, mode, src: await openSource(r) }); } catch (e) { setErr(errorText(e)); }
    setBusy('');
  }

  // ---- replies
  async function loadReplies(id: string) {
    const { data } = await supabase.from('document_markup_replies').select('*').eq('markup_id', id).order('created_at');
    setReplies((r) => ({ ...r, [id]: (data as Reply[]) ?? [] }));
  }
  async function addReply(m: Markup, body: string) {
    const { error } = await supabase.from('document_markup_replies').insert({ markup_id: m.id, org_id: m.org_id, body, author_id: userId });
    if (error) setErr(errorText(error)); else loadReplies(m.id);
  }
  useEffect(() => { if (sel && !replies[sel]) loadReplies(sel); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sel]);

  const list = marks.filter((m) => filter === 'all' || (filter === 'open' && m.status === 'open') || (filter === 'mine' && mine(m)) || (filter === 'page' && m.page === page))
    .sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
  const onPage = marks.filter((m) => m.page === page).sort(byZ);
  const selM = marks.find((m) => m.id === sel);
  // Style changes edit a markup only while the Select tool is active, so picking a style for the next drawing never changes the last one.
  const selEdit = !!selM && editable(selM) && tool === 'select';
  const marksRef = useRef(marks); marksRef.current = marks;

  // Picking a markup loads its style into the bar; changing the bar restyles it.
  useEffect(() => {
    if (!selM || tool !== 'select') return;
    const d = selM.data;
    setSt((s0) => ({ ...s0, width: d.width ?? s0.width, dash: d.dash ?? 'solid', fill: d.fill ?? null, fillOpacity: d.fillOpacity ?? s0.fillOpacity,
      font: d.font ?? 'Helvetica', size: d.size ?? s0.size, bold: !!d.bold, italic: !!d.italic }));
    if (selM.color) setColor(selM.color);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);
  function restyle(patch: Partial<Style>) {
    setSt((s0) => ({ ...s0, ...patch }));
    if (!selM || !selEdit) return;
    // Read the latest copy so two quick changes don't overwrite each other.
    const cur = marksRef.current.find((m) => m.id === selM.id) ?? selM;
    const d: MarkupData = { ...cur.data };
    if (patch.width != null) d.width = patch.width;
    if (patch.dash) d.dash = patch.dash === 'solid' ? undefined : patch.dash;
    if ('fill' in patch) d.fill = patch.fill ?? undefined;
    if (patch.fillOpacity != null) d.fillOpacity = patch.fillOpacity;
    if (patch.font) d.font = patch.font;
    if (patch.size != null) d.size = patch.size;
    if (patch.bold != null) d.bold = patch.bold || undefined;
    if (patch.italic != null) d.italic = patch.italic || undefined;
    marksRef.current = marksRef.current.map((m) => (m.id === selM.id ? { ...m, data: d } : m));
    update(selM.id, { data: d });
  }
  function restack(where: 'front' | 'back' | 'up' | 'down') {
    if (!selM || !selEdit) return;
    const zs = onPage.map((m) => m.data.z ?? 0), cur = selM.data.z ?? 0;
    const z = where === 'front' ? Math.max(...zs) + 1 : where === 'back' ? Math.min(...zs) - 1 : where === 'up' ? cur + 1.5 : cur - 1.5;
    update(selM.id, { data: { ...selM.data, z } });
  }
  const showText = TEXT_KINDS.includes((selM?.kind ?? tool) as MarkupKind);
  const showFill = FILL_KINDS.includes((selM?.kind ?? tool) as MarkupKind);

  return (
    <div className="vw" role="dialog" aria-label={`Viewer — ${doc.title}`}>
      <header className="vw-top">
        <div className="vw-title"><strong>{doc.doc_number ? `${doc.doc_number} · ` : ''}{doc.title}</strong>
          <select value={rev?.id} onChange={(e) => { setRevId(e.target.value); setCmp(null); }}>
            {revs.map((r) => <option key={r.id} value={r.id}>Rev {r.revision}{r.id === doc.current_revision_id ? ' (current)' : r.superseded_at ? ' (superseded)' : ''}</option>)}</select></div>
        <div className="vw-actions">
          <button className="btn sm" onClick={doPrint} disabled={!src}>Print</button>
          <button className="btn sm" onClick={doDownload} disabled={!src}>Download</button>
          <button className="btn sm" onClick={() => setSending(true)} disabled={!src}>Send</button>
          {canWrite && <button className="btn sm primary" onClick={doSaveRevision} disabled={!src || !marks.length}>Save as new revision</button>}
          <button className="btn sm" onClick={onClose} aria-label="Close viewer">Close</button>
        </div>
      </header>
      <div className="vw-tools" role="toolbar" aria-label="Markup tools">
        {TOOLS.filter((t) => canWrite || t.t === 'select' || t.t === 'pan').map((t) => (
          <button key={t.t} className={`vw-tool ${tool === t.t ? 'on' : ''}`} onClick={() => { setTool(t.t); setDraft(null); }} title={`${t.label} (${t.key.toUpperCase()})`}>{t.label}</button>))}
        {canWrite && <>
          <span className="vw-sep" />
          {COLORS.map((c) => <button key={c} className={`vw-swatch ${color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => { setColor(c); if (selM && editable(selM)) update(selM.id, { color: c }); }} aria-label={`Color ${c}`} />)}
          {tool === 'stamp' && <select value={stamp} onChange={(e) => setStamp(e.target.value)} aria-label="Stamp">{STAMPS.map((s) => <option key={s}>{s}</option>)}</select>}
          {tool === 'shape' && <select value={shapeKey} onChange={(e) => setShapeKey(e.target.value)} aria-label="Shape">
            {groups(SHAPES).map(([g, xs]) => <optgroup key={g} label={g}>{xs.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>)}</select>}
          {tool === 'symbol' && <select value={symbolKey} onChange={(e) => setSymbolKey(e.target.value)} aria-label="Piping symbol">
            {groups(SYMBOLS).map(([g, xs]) => <optgroup key={g} label={g}>{xs.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>)}</select>}
          {tool === 'weld' && <label className="small vw-check"><input type="checkbox" checked={weldField} onChange={(e) => setWeldField(e.target.checked)} /> Field weld (FW)</label>}
          {tool === 'pipe' && <label className="small vw-check"><input type="checkbox" checked={bendWelds} onChange={(e) => setBendWelds(e.target.checked)} /> Weld at each bend</label>}
        </>}
        <span className="vw-sep" />
        <button className="btn sm" onClick={() => setZoom(Math.max(0.2, (zoom === 'fit' ? scale : zoom) / 1.25))}>−</button>
        <span className="small">{Math.round(scale * 100)}%</span>
        <button className="btn sm" onClick={() => setZoom(Math.min(4, (zoom === 'fit' ? scale : zoom) * 1.25))}>+</button>
        <button className="btn sm" onClick={() => setZoom('fit')}>Fit</button>
        <span className="vw-sep" />
        <button className="btn sm" onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1}>‹</button>
        <span className="small">Page <input className="vw-page" value={page} onChange={(e) => { const n = parseInt(e.target.value, 10); if (n >= 1 && n <= pages) setPage(n); }} /> of {pages}</span>
        <button className="btn sm" onClick={() => setPage(Math.min(pages, page + 1))} disabled={page >= pages}>›</button>
        {cal && <span className="small muted">Scale: 1 pt = {cal.scale.toPrecision(3)} {cal.unit}</span>}
        {(tool === 'polygon' || tool === 'measure_area') && <span className="small muted">Click points · click the first point, double-click or Enter to finish · Esc to cancel</span>}
        {tool === 'pipe' && <span className="small muted">Click each bend · double-click or Enter to end the run</span>}
        {(tool === 'symbol' || tool === 'dimension') && <span className="small muted">Drag along the pipe to set direction and size{tool === 'symbol' ? ' (or click for a standard size)' : ''} · Shift snaps to iso angles</span>}
      </div>
      {canWrite && (
        <div className="vw-tools vw-style" role="toolbar" aria-label={selEdit ? 'Selected markup style' : 'Markup style'}>
          <span className="small muted">{selEdit ? `Selected ${KIND_LABEL[selM!.kind].toLowerCase()}:` : 'Style:'}</span>
          <label className="small">Line <input className="vw-num" type="number" min={0.25} max={24} step={0.25} value={st.width}
            onChange={(e) => { const v = parseFloat(e.target.value); if (v > 0 && v <= 24) restyle({ width: v }); }} aria-label="Line thickness (points)" /> pt</label>
          <select value={st.dash} onChange={(e) => restyle({ dash: e.target.value as Style['dash'] })} aria-label="Line style">
            <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select>
          {showFill && <>
            <select value={st.fill ?? ''} onChange={(e) => restyle({ fill: e.target.value || null })} aria-label="Fill">
              <option value="">No fill</option>{COLORS.map((c) => <option key={c} value={c}>Fill {c}</option>)}<option value="#fde047">Fill yellow</option></select>
            {st.fill && <label className="small">Opacity <input className="vw-num" type="number" min={5} max={100} step={5} value={Math.round(st.fillOpacity * 100)}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 5 && v <= 100) restyle({ fillOpacity: v / 100 }); }} />%</label>}
          </>}
          {showText && <>
            <span className="vw-sep" />
            <select value={st.font} onChange={(e) => restyle({ font: e.target.value as Style['font'] })} aria-label="Font">{FONTS.map((f) => <option key={f} value={f}>{f === 'Times' ? 'Times (serif)' : f === 'Courier' ? 'Courier (mono)' : 'Helvetica (sans)'}</option>)}</select>
            <label className="small">Size <input className="vw-num" type="number" min={4} max={96} step={1} value={st.size}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (v >= 4 && v <= 96) restyle({ size: v }); }} aria-label="Font size" /></label>
            <button className={`vw-tool ${st.bold ? 'on' : ''}`} onClick={() => restyle({ bold: !st.bold })} aria-pressed={st.bold} title="Bold"><b>B</b></button>
            <button className={`vw-tool ${st.italic ? 'on' : ''}`} onClick={() => restyle({ italic: !st.italic })} aria-pressed={st.italic} title="Italic"><i>I</i></button>
          </>}
          {selEdit && <>
            <span className="vw-sep" />
            <button className="btn sm" onClick={() => restack('front')} title="Bring to front">To front</button>
            <button className="btn sm" onClick={() => restack('up')} title="Bring forward one step">Forward</button>
            <button className="btn sm" onClick={() => restack('down')} title="Send backward one step">Backward</button>
            <button className="btn sm" onClick={() => restack('back')} title="Send to back">To back</button>
            {selM!.kind === 'weld' && <label className="small vw-check"><input type="checkbox" checked={!!selM!.data.field} onChange={(e) => update(selM!.id, { data: { ...selM!.data, field: e.target.checked || undefined } })} /> FW</label>}
          </>}
          <span className="vw-sep" />
          <label className="small vw-check"><input type="checkbox" checked={isoGrid} onChange={(e) => setIsoGrid(e.target.checked)} /> Iso grid</label>
          <label className="small vw-check"><input type="checkbox" checked={isoOn} onChange={(e) => setIsoOn(e.target.checked)} /> Iso snap</label>
        </div>)}
      {(err || msg || busy) && <div className="vw-msg">{err && <span className="error">{err} <button className="btn sm" onClick={() => setErr('')}>✕</button></span>}{msg && <span className="info">{msg} <button className="btn sm" onClick={() => setMsg('')}>✕</button></span>}{busy && <span className="muted">{busy}</span>}</div>}
      <div className="vw-body">
        <div className="vw-stage" ref={wrapRef}>
          {!src && !err && <p className="muted" style={{ padding: 24 }}>Opening…</p>}
          <div className={`vw-pages ${cmp?.mode === 'side' ? 'vw-pages--side' : ''}`}>
            {cmp?.mode === 'side' && <div className="vw-page-box"><span className="vw-badge">Rev {revs.find((r) => r.id === cmp.id)?.revision}</span><canvas ref={cmpRef} /></div>}
            {cmp?.mode === 'overlay' && <canvas ref={cmpRef} style={{ display: 'none' }} />}
            <div className="vw-page-box" style={{ width: size.w * scale, height: size.h * scale }}>
              {cmp && <span className="vw-badge">{cmp.mode === 'overlay' ? `Overlay: red = rev ${revs.find((r) => r.id === cmp.id)?.revision}, blue = rev ${rev?.revision}` : `Rev ${rev?.revision}`}</span>}
              <canvas ref={canvasRef} />
              <svg ref={svgRef} className={`vw-ink vw-ink--${tool}`} viewBox={`0 0 ${size.w} ${size.h}`} width={size.w * scale} height={size.h * scale}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onDoubleClick={finishPoly}>
                {isoGrid && <>
                  <defs><pattern id="vw-iso" width={34.64} height={20} patternUnits="userSpaceOnUse">
                    <path d="M0 20 L34.64 0 M0 0 L34.64 20 M0 0 V20 M-17.32 10 L0 0 M0 20 L-17.32 10 M34.64 0 L51.96 10 M34.64 20 L51.96 10" stroke="#2563eb" strokeWidth={0.3} opacity={0.45} fill="none" /></pattern></defs>
                  <rect x={0} y={0} width={size.w} height={size.h} fill="url(#vw-iso)" pointerEvents="none" />
                </>}
                {hitRects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="#facc15" opacity={0.45} />)}
                {onPage.map((m) => <Ink key={m.id} m={m} selected={m.id === sel} name={names.get(m.author_id ?? '') ?? ''} />)}
                {draft && <Ink m={{ ...draft, id: 'draft', color, status: 'open' } as Markup} selected={false} name="" />}
              </svg>
            </div>
          </div>
        </div>
        <aside className="vw-side">
          <div className="seg vw-tabs"><button aria-selected={panel === 'markups'} onClick={() => setPanel('markups')}>Markups ({marks.length})</button>
            <button aria-selected={panel === 'search'} onClick={() => setPanel('search')}>Search</button>
            <button aria-selected={panel === 'revisions'} onClick={() => setPanel('revisions')}>Revisions</button></div>
          {panel === 'markups' && <>
            <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">All markups</option><option value="open">Open</option><option value="mine">Mine</option><option value="page">This page</option></select>
            <ul className="vw-list">
              {list.map((m) => (
                <li key={m.id} className={m.id === sel ? 'on' : ''}>
                  <button className="vw-item" onClick={() => { setPage(m.page); setSel(m.id); setTool('select'); }}>
                    <span className="vw-dot" style={{ background: m.color ?? '#e5251f' }} />
                    <span><b>{KIND_LABEL[m.kind]}</b> · p{m.page}{labelOf(m) ? ` · ${labelOf(m)}` : ''}<br />
                      <span className="small muted">{names.get(m.author_id ?? '') ?? 'Someone'} · {new Date(m.created_at).toLocaleDateString()}</span></span>
                    <span className={`pm-status pm-status--${m.status === 'resolved' ? 'good' : m.status === 'rejected' ? 'bad' : 'open'}`}>{m.status}</span>
                  </button>
                  {m.id === sel && (
                    <div className="vw-detail">
                      <textarea rows={2} placeholder="Comment" defaultValue={m.comment ?? ''} disabled={!editable(m)} onBlur={(e) => { if (e.target.value !== (m.comment ?? '')) update(m.id, { comment: e.target.value || null }); }} />
                      {(['text', 'callout', 'textbox', 'shape', 'dimension', 'pipe', 'symbol'] as MarkupKind[]).includes(m.kind) && editable(m) && <textarea rows={2} placeholder={m.kind === 'pipe' ? 'Line number / spec (e.g. 6"-P-1001-A1)' : m.kind === 'dimension' ? 'Override text (blank = measured length)' : 'Text'} defaultValue={m.data.text ?? ''} onBlur={(e) => update(m.id, { data: { ...m.data, text: e.target.value } })} />}
                      <div className="row">
                        {canWrite && <select value={m.status} onChange={(e) => update(m.id, { status: e.target.value as Markup['status'] })}><option value="open">Open</option><option value="resolved">Resolved</option><option value="rejected">Rejected</option></select>}
                        {(mine(m) || canManage) && canWrite && <button className="btn sm danger" onClick={() => remove(m.id)}>Delete</button>}
                      </div>
                      <div className="vw-replies">
                        {(replies[m.id] ?? []).map((r) => <p key={r.id} className="small"><b>{names.get(r.author_id ?? '') ?? 'Someone'}:</b> {r.body}</p>)}
                        {canWrite && <form onSubmit={(e) => { e.preventDefault(); const i = (e.currentTarget.elements.namedItem('r') as HTMLInputElement); if (i.value.trim()) { addReply(m, i.value.trim()); i.value = ''; } }}>
                          <input name="r" placeholder="Reply…" /></form>}
                      </div>
                    </div>)}
                </li>))}
              {!list.length && <li className="small muted" style={{ padding: 8 }}>No markups yet.{canWrite ? ' Pick a tool above and draw on the page.' : ''}</li>}
            </ul>
            {marks.length > 0 && <button className="btn sm" onClick={() => {
              const rows = [['Page', 'Type', 'Value', 'Comment', 'Author', 'Date', 'Status'], ...list.map((m) => [m.page, KIND_LABEL[m.kind], labelOf(m) ?? '', m.comment ?? '', names.get(m.author_id ?? '') ?? '', m.created_at.slice(0, 10), m.status])];
              download(`${(doc.doc_number || doc.title).replace(/[^\w.-]+/g, '_')}_rev${rev?.revision}_markups.csv`, rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n'));
            }}>Export markup list</button>}
          </>}
          {panel === 'search' && <>
            <form className="row" onSubmit={(e) => { e.preventDefault(); runSearch(); }}><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find text in this PDF" /><button className="btn sm">Find</button></form>
            {src?.kind !== 'pdf' && <p className="small muted">Text search works on PDFs with a text layer.</p>}
            <ul className="vw-list">{hits.map((h) => <li key={h.page}><button className="vw-item" onClick={() => setPage(h.page)}>Page {h.page}<span className="small muted">{h.count} match{h.count > 1 ? 'es' : ''}</span></button></li>)}</ul>
          </>}
          {panel === 'revisions' && <>
            <ul className="vw-list">{revs.map((r) => (
              <li key={r.id} className={r.id === rev?.id ? 'on' : ''}>
                <div className="vw-item vw-item--static"><span><b>Rev {r.revision}</b>{r.id === doc.current_revision_id ? ' · current' : ''}<br />
                  <span className="small muted">{new Date(r.uploaded_at).toLocaleDateString()} · {names.get(r.uploaded_by ?? '') ?? ''}</span>
                  {r.change_note && <><br /><span className="small">{r.change_note}</span></>}</span></div>
                {r.id !== rev?.id && <div className="row"><button className="btn sm" onClick={() => startCompare(r.id, 'side')}>Side by side</button><button className="btn sm" onClick={() => startCompare(r.id, 'overlay')}>Overlay</button></div>}
              </li>))}</ul>
            {cmp && <button className="btn sm" onClick={() => setCmp(null)}>Stop comparing</button>}
          </>}
        </aside>
      </div>
      {ask && <AskBox ask={ask} onClose={() => setAsk(null)} />}
      {sending && <SendBox doc={doc} rev={rev} flat={flat} onClose={() => setSending(false)} onSent={(m) => { setSending(false); setMsg(m); }} />}
    </div>
  );
}

function Ink({ m, selected, name }: { m: Markup; selected: boolean; name: string }) {
  const s = shape(m), d = m.data, c = m.color ?? '#e5251f', lab = labelOf(m), at = labelAt(m), op = m.status === 'rejected' ? 0.35 : 1;
  const b = selected ? bbox(m) : null;
  const dash = m.kind === 'symbol' || m.kind === 'weld' ? undefined : dashArray(d)?.map((v) => v * Math.max(1, s.width / 2)).join(' ');
  const meas = m.kind.startsWith('measure') || m.kind === 'dimension';
  const ff = fontCss(d), fz = d.size ?? (meas ? 10 : m.kind === 'weld' ? 9 : 12);
  const fw = d.bold || meas || m.kind === 'weld' ? 700 : 400, fs = d.italic || (m.kind === 'signature' && !d.font) ? 'italic' : 'normal';
  return (
    <g opacity={op}>
      {s.fill && <path d={s.fill} fill={s.fillColor ?? c} fillOpacity={s.fillOpacity ?? 1} stroke="none" />}
      {s.stroke && <path d={s.stroke} fill="none" stroke={c} strokeWidth={s.width} strokeOpacity={m.kind === 'highlight' ? 0.35 : 1} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />}
      {m.kind === 'stamp' && at && (() => { const w = Math.max((lab ?? '').length * 9.4, 60) + 20; return <g>
        <rect x={at[0]} y={at[1]} width={w} height={44} fill="none" stroke={c} strokeWidth={2.5} rx={3} />
        <text x={at[0] + 10} y={at[1] + 22} fill={c} fontSize={14} fontWeight={700} fontFamily="Helvetica, Arial, sans-serif">{lab}</text>
        <text x={at[0] + 10} y={at[1] + 36} fill={c} fontSize={8} fontFamily="Helvetica, Arial, sans-serif">{`${d.by ?? ''} ${d.date ?? ''}`}</text></g>; })()}
      {m.kind === 'note' && at && <g><rect x={at[0]} y={at[1]} width={14} height={14} fill={c} rx={2} /><title>{`${name}: ${m.comment ?? ''}`}</title></g>}
      {(m.kind === 'textbox' || m.kind === 'shape') && lab && d.w != null && (() => {
        const box = norm(d), lines = lab.split('\n'), total = lines.length * (fz + 2), mid = m.kind === 'shape';
        const top = mid ? box.y + Math.max(4, (box.h - total) / 2) : box.y + 6;
        return <text fill={c} fontSize={fz} fontWeight={fw} fontStyle={fs} fontFamily={ff} textAnchor={mid ? 'middle' : 'start'}>
          {lines.map((ln, i) => <tspan key={i} x={mid ? box.x + box.w / 2 : box.x + 6} y={top + (i + 1) * (fz + 2) - 2}>{ln}</tspan>)}</text>;
      })()}
      {m.kind !== 'stamp' && m.kind !== 'note' && m.kind !== 'textbox' && m.kind !== 'shape' && lab != null && at && (
        <text x={at[0] + 2} y={at[1] + fz} fill={c} fontSize={fz} fontWeight={fw} fontStyle={fs} fontFamily={ff}
          paintOrder="stroke" stroke="#fff" strokeWidth={meas || m.kind === 'callout' || m.kind === 'pipe' || m.kind === 'weld' ? 3 : 0}>
          {lab.split('\n').map((ln, i) => <tspan key={i} x={at[0] + 2} dy={i ? fz + 2 : 0}>{ln}</tspan>)}
        </text>)}
      {m.kind === 'signature' && at && d.date && <text x={at[0] + 2} y={at[1] + (d.size ?? 16) + 12} fill={c} fontSize={8} fontFamily="Helvetica, Arial, sans-serif">{d.date}</text>}
      {b && <rect x={b.x - 4} y={b.y - 4} width={b.w + 8} height={b.h + 8} fill="none" stroke="#2563eb" strokeDasharray="4 3" strokeWidth={1} />}
    </g>
  );
}

function AskBox({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [v, setV] = useState(ask.value ?? '');
  return (
    <Modal title={ask.title} onClose={onClose}>
      <form className="pm-form" onSubmit={(e) => { e.preventDefault(); ask.onOk(v); onClose(); }}>
        <label className="w12">{ask.label}{ask.multiline ? <textarea autoFocus rows={3} value={v} onChange={(e) => setV(e.target.value)} /> : <input autoFocus value={v} onChange={(e) => setV(e.target.value)} />}</label>
        <div className="w12 row"><button className="btn primary">OK</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

function SendBox({ doc, rev, flat, onClose, onSent }: { doc: Doc; rev?: Revision; flat: () => Promise<Uint8Array<ArrayBuffer>>; onClose: () => void; onSent: (m: string) => void }) {
  const [to, setTo] = useState(''); const [note, setNote] = useState('');
  const link = `${window.location.origin}/org/${doc.org_id}/projects/${doc.project_id ?? ''}/documents?open=${doc.id}`;
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const b = await flat(); const name = `${(doc.doc_number || doc.title).replace(/[^\w.-]+/g, '_')}_rev${rev?.revision}_marked.pdf`;
    const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    const subject = `${doc.doc_number ? doc.doc_number + ' ' : ''}${doc.title} — Rev ${rev?.revision}`;
    const body = `${note}\n\nMarked-up copy attached (${name}).\nTeam members can open it in Draco: ${link}`;
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    onSent(`Your email app opened with the message. Attach ${name} (just downloaded).`);
  }
  return (
    <Modal title="Send" onClose={onClose}>
      <form className="pm-form" onSubmit={go}>
        <label className="w12">To (email)<input type="email" multiple value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" /></label>
        <label className="w12">Message<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Please review the markups on…" /></label>
        <p className="small muted w12">Downloads the marked-up PDF and opens your email app with a link back to this document in Draco. Sending straight from Draco comes with invite emails.</p>
        <div className="w12 row"><button className="btn primary">Send</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}
