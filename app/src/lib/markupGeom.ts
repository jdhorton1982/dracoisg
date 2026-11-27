// Markup geometry in PDF points (page at scale 1, origin top-left, y down).
// The same SVG paths draw the on-screen overlay and the flattened PDF
// (pdf-lib drawSvgPath), so printed output matches the screen.
//
// Shapes follow Visio / Bluebeam. Piping isometrics are drawn in the Piping
// Drawings module (the IsoSketch program), not with viewer markups.
import type { Markup, MarkupData, MarkupKind, Pt } from './docs';

export const STAMPS = ['APPROVED', 'APPROVED AS NOTED', 'REVISE & RESUBMIT', 'REJECTED', 'REVIEWED', 'AS-BUILT', 'FOR CONSTRUCTION', 'VOID'];
export const COLORS = ['#e5251f', '#1f6feb', '#16a34a', '#d97706', '#9333ea', '#111111', '#ffffff'];
export const FONTS = ['Helvetica', 'Times', 'Courier'] as const;
export const KIND_LABEL: Record<MarkupKind, string> = { pen: 'Pen', highlight: 'Highlight', text: 'Text', callout: 'Callout', cloud: 'Cloud',
  arrow: 'Arrow', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', measure_length: 'Length', measure_area: 'Area',
  stamp: 'Stamp', signature: 'Signature', note: 'Note', shape: 'Shape', textbox: 'Text box', dimension: 'Dimension'
 };

/** Visio / Bluebeam shape library (drawn inside the dragged box). */
export const SHAPES: { key: string; label: string; group: string }[] = [
  { key: 'process', label: 'Process', group: 'Flowchart' }, { key: 'decision', label: 'Decision', group: 'Flowchart' },
  { key: 'terminator', label: 'Start / end', group: 'Flowchart' }, { key: 'data', label: 'Data (in/out)', group: 'Flowchart' },
  { key: 'document', label: 'Document', group: 'Flowchart' }, { key: 'database', label: 'Database / tank', group: 'Flowchart' },
  { key: 'predefined', label: 'Predefined process', group: 'Flowchart' }, { key: 'offpage', label: 'Off-page connector', group: 'Flowchart' },
  { key: 'roundrect', label: 'Rounded box', group: 'Basic' }, { key: 'triangle', label: 'Triangle', group: 'Basic' },
  { key: 'diamond', label: 'Diamond', group: 'Basic' }, { key: 'pentagon', label: 'Pentagon', group: 'Basic' },
  { key: 'hexagon', label: 'Hexagon', group: 'Basic' }, { key: 'octagon', label: 'Octagon', group: 'Basic' },
  { key: 'star', label: 'Star', group: 'Basic' }, { key: 'block_arrow', label: 'Block arrow', group: 'Basic' },
  { key: 'cross', label: 'Cross', group: 'Basic' }, { key: 'cylinder', label: 'Cylinder (vessel)', group: 'Equipment' },
  { key: 'vessel_h', label: 'Horizontal vessel', group: 'Equipment' }, { key: 'pump', label: 'Pump', group: 'Equipment' },
  { key: 'motor', label: 'Motor (M)', group: 'Equipment' }, { key: 'exchanger', label: 'Heat exchanger', group: 'Equipment' },
  { key: 'instrument', label: 'Instrument bubble', group: 'Equipment' }, { key: 'north', label: 'North arrow', group: 'Drawing' },
  { key: 'revtri', label: 'Revision triangle', group: 'Drawing' }, { key: 'section', label: 'Section mark', group: 'Drawing' },
];

const f = (n: number) => Math.round(n * 100) / 100;
export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export function polyArea(p: Pt[]) { let s = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; }
export const norm = (d: MarkupData) => {
  const x = d.w! < 0 ? d.x! + d.w! : d.x!, y = d.h! < 0 ? d.y! + d.h! : d.y!;
  return { x, y, w: Math.abs(d.w!), h: Math.abs(d.h!) };
};

/** Shift-drag: snap the line a→b to 15° steps. */
export function angleSnap(a: Pt, b: Pt): Pt {
  const len = dist(a, b); if (len < 1) return b;
  const step = Math.PI / 12, ang = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / step) * step;
  return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
}
function frame(a: Pt, b: Pt) {
  const L = dist(a, b) || 1, s: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { s, u: [-s[1], s[0]] as Pt, L };
}
const P = (c: Pt, fr: { s: Pt; u: Pt }, along: number, across: number): Pt => [c[0] + fr.s[0] * along + fr.u[0] * across, c[1] + fr.s[1] * along + fr.u[1] * across];
const M = (p: Pt) => `M ${f(p[0])} ${f(p[1])}`;
const Lto = (p: Pt) => ` L ${f(p[0])} ${f(p[1])}`;
const seg = (a: Pt, b: Pt) => `${M(a)}${Lto(b)}`;
const poly = (p: Pt[], close: boolean) => p.length ? `${M(p[0])}${p.slice(1).map(Lto).join('')}${close ? ' Z' : ''}` : '';
const circ = (c: Pt, r: number) => `M ${f(c[0] - r)} ${f(c[1])} A ${f(r)} ${f(r)} 0 1 0 ${f(c[0] + r)} ${f(c[1])} A ${f(r)} ${f(r)} 0 1 0 ${f(c[0] - r)} ${f(c[1])} Z`;

/** Revision cloud: scallops along a rectangle. */
export function cloudPath(d: MarkupData) {
  const { x, y, w, h } = norm(d);
  const r = Math.max(4, Math.min(12, Math.min(w, h) / 6));
  const side = (x1: number, y1: number, x2: number, y2: number) => {
    const len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.round(len / (r * 2)));
    let s = '';
    for (let i = 1; i <= n; i++) { const px = x1 + ((x2 - x1) * i) / n, py = y1 + ((y2 - y1) * i) / n; s += ` A ${f(len / n / 2)} ${f(len / n / 2)} 0 0 1 ${f(px)} ${f(py)}`; }
    return s;
  };
  return `M ${f(x)} ${f(y)}${side(x, y, x + w, y)}${side(x + w, y, x + w, y + h)}${side(x + w, y + h, x, y + h)}${side(x, y + h, x, y)} Z`;
}
export function ellipsePath(d: MarkupData) {
  const { x, y, w, h } = norm(d); const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  return `M ${f(cx - rx)} ${f(cy)} A ${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)} A ${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)} Z`;
}
export function arrowHead(a: Pt, b: Pt, size = 10) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const p1: Pt = [b[0] - size * Math.cos(ang - 0.45), b[1] - size * Math.sin(ang - 0.45)];
  const p2: Pt = [b[0] - size * Math.cos(ang + 0.45), b[1] - size * Math.sin(ang + 0.45)];
  return `M ${f(b[0])} ${f(b[1])} L ${f(p1[0])} ${f(p1[1])} L ${f(p2[0])} ${f(p2[1])} Z`;
}
const ticks = (a: Pt, b: Pt, s = 6) => {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2, dx = Math.cos(ang) * s, dy = Math.sin(ang) * s;
  return `M ${f(a[0] - dx)} ${f(a[1] - dy)} L ${f(a[0] + dx)} ${f(a[1] + dy)} M ${f(b[0] - dx)} ${f(b[1] - dy)} L ${f(b[0] + dx)} ${f(b[1] + dy)}`;
};

// ---------------------------------------------------------------- shapes
function shapePath(d: MarkupData): string {
  const { x, y, w, h } = norm(d), cx = x + w / 2, cy = y + h / 2, R = (n: number, rot = -Math.PI / 2) =>
    poly(Array.from({ length: n }, (_, i) => [cx + (w / 2) * Math.cos(rot + (2 * Math.PI * i) / n), cy + (h / 2) * Math.sin(rot + (2 * Math.PI * i) / n)] as Pt), true);
  const r = Math.min(w, h) * 0.18;
  switch (d.shape) {
    case 'decision': case 'diamond': return poly([[cx, y], [x + w, cy], [cx, y + h], [x, cy]], true);
    case 'terminator': { const rr = h / 2; return `M ${f(x + rr)} ${f(y)} H ${f(x + w - rr)} A ${f(rr)} ${f(rr)} 0 0 1 ${f(x + w - rr)} ${f(y + h)} H ${f(x + rr)} A ${f(rr)} ${f(rr)} 0 0 1 ${f(x + rr)} ${f(y)} Z`; }
    case 'data': { const k = w * 0.18; return poly([[x + k, y], [x + w, y], [x + w - k, y + h], [x, y + h]], true); }
    case 'document': return `M ${f(x)} ${f(y)} H ${f(x + w)} V ${f(y + h * 0.85)} Q ${f(x + w * 0.75)} ${f(y + h * 0.7)} ${f(cx)} ${f(y + h * 0.85)} Q ${f(x + w * 0.25)} ${f(y + h)} ${f(x)} ${f(y + h * 0.85)} Z`;
    case 'database': case 'cylinder': { const e = Math.min(h * 0.15, w * 0.25);
      return `M ${f(x)} ${f(y + e)} A ${f(w / 2)} ${f(e)} 0 0 1 ${f(x + w)} ${f(y + e)} V ${f(y + h - e)} A ${f(w / 2)} ${f(e)} 0 0 1 ${f(x)} ${f(y + h - e)} Z M ${f(x)} ${f(y + e)} A ${f(w / 2)} ${f(e)} 0 0 0 ${f(x + w)} ${f(y + e)}`; }
    case 'vessel_h': { const e = Math.min(w * 0.15, h * 0.4);
      return `M ${f(x + e)} ${f(y)} H ${f(x + w - e)} A ${f(e)} ${f(h / 2)} 0 0 1 ${f(x + w - e)} ${f(y + h)} H ${f(x + e)} A ${f(e)} ${f(h / 2)} 0 0 1 ${f(x + e)} ${f(y)} Z`; }
    case 'predefined': { const k = w * 0.1; return `M ${f(x)} ${f(y)} h ${f(w)} v ${f(h)} h ${f(-w)} Z M ${f(x + k)} ${f(y)} V ${f(y + h)} M ${f(x + w - k)} ${f(y)} V ${f(y + h)}`; }
    case 'offpage': return poly([[x, y], [x + w, y], [x + w, y + h * 0.7], [cx, y + h], [x, y + h * 0.7]], true);
    case 'roundrect': return `M ${f(x + r)} ${f(y)} H ${f(x + w - r)} Q ${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)} V ${f(y + h - r)} Q ${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)} H ${f(x + r)} Q ${f(x)} ${f(y + h)} ${f(x)} ${f(y + h - r)} V ${f(y + r)} Q ${f(x)} ${f(y)} ${f(x + r)} ${f(y)} Z`;
    case 'triangle': return poly([[cx, y], [x + w, y + h], [x, y + h]], true);
    case 'pentagon': return R(5); case 'hexagon': return R(6, 0); case 'octagon': return R(8, Math.PI / 8);
    case 'star': return poly(Array.from({ length: 10 }, (_, i) => { const rr = i % 2 ? 0.4 : 1, a = -Math.PI / 2 + (Math.PI * i) / 5; return [cx + (w / 2) * rr * Math.cos(a), cy + (h / 2) * rr * Math.sin(a)] as Pt; }), true);
    case 'block_arrow': return poly([[x, y + h * 0.3], [x + w * 0.6, y + h * 0.3], [x + w * 0.6, y], [x + w, cy], [x + w * 0.6, y + h], [x + w * 0.6, y + h * 0.7], [x, y + h * 0.7]], true);
    case 'cross': { const a = w * 0.33, b = h * 0.33; return poly([[x + a, y], [x + w - a, y], [x + w - a, y + b], [x + w, y + b], [x + w, y + h - b], [x + w - a, y + h - b], [x + w - a, y + h], [x + a, y + h], [x + a, y + h - b], [x, y + h - b], [x, y + b], [x + a, y + b]], true); }
    case 'pump': { const rr = Math.min(w, h) / 2; return `${circ([cx, cy], rr)} ${seg([cx, cy - rr], [cx + rr, cy - rr])} ${seg([cx - rr * 0.7, cy + rr * 0.7], [cx - rr, cy + rr])} ${seg([cx + rr * 0.7, cy + rr * 0.7], [cx + rr, cy + rr])} ${seg([cx - rr, cy + rr], [cx + rr, cy + rr])}`; }
    case 'motor': case 'instrument': { const rr = Math.min(w, h) / 2; return circ([cx, cy], rr) + (d.shape === 'instrument' ? ` ${seg([cx - rr, cy], [cx + rr, cy])}` : ''); }
    case 'exchanger': { const rr = Math.min(w, h) / 2; return `${circ([cx, cy], rr)} ${poly([[cx - rr, cy], [cx - rr * 0.4, cy - rr * 0.6], [cx + rr * 0.4, cy + rr * 0.6], [cx + rr, cy]], false)}`; }
    case 'north': return `${circ([cx, cy], Math.min(w, h) / 2)} ${poly([[cx, y], [cx + w * 0.15, cy], [cx, cy - h * 0.08], [cx - w * 0.15, cy]], true)}`;
    case 'revtri': return poly([[cx, y], [x + w, y + h], [x, y + h]], true);
    case 'section': { const rr = Math.min(w, h) / 2; return `${circ([cx, cy], rr)} ${seg([cx - rr, cy], [cx + rr, cy])}`; }
    default: return `M ${f(x)} ${f(y)} h ${f(w)} v ${f(h)} h ${f(-w)} Z`;
  }
}

/** Stroke path, optional filled path, and stroke width for a markup. */
export function shape(m: Pick<Markup, 'kind' | 'data'>): { stroke?: string; fill?: string; fillOpacity?: number; fillColor?: string | null; width: number } {
  const d = m.data, w = d.width ?? 2;
  const withFill = (path: string) => (d.fill ? { stroke: path, fill: path, fillColor: d.fill, fillOpacity: d.fillOpacity ?? 0.25, width: w } : { stroke: path, width: w });
  switch (m.kind) {
    case 'pen': return { stroke: poly(d.points ?? [], false), width: w };
    case 'highlight': return { stroke: poly(d.points ?? [], false), width: d.width ?? 14 };
    case 'line': return { stroke: seg(d.a!, d.b!), width: w };
    case 'arrow': return { stroke: seg(d.a!, d.b!), fill: arrowHead(d.a!, d.b!, 8 + w * 2), width: w };
    case 'measure_length': return { stroke: `${seg(d.a!, d.b!)} ${ticks(d.a!, d.b!)}`, width: w };
    case 'dimension': {
      const fr = frame(d.a!, d.b!), e = 8;
      return { stroke: `${seg(d.a!, d.b!)} ${seg(P(d.a!, fr, 0, -e), P(d.a!, fr, 0, e))} ${seg(P(d.b!, fr, 0, -e), P(d.b!, fr, 0, e))}`,
        fill: `${arrowHead(d.b!, d.a!, 7 + w)} ${arrowHead(d.a!, d.b!, 7 + w)}`, width: w };
    }
    case 'rect': case 'textbox': { const n = norm(d); return withFill(`M ${f(n.x)} ${f(n.y)} h ${f(n.w)} v ${f(n.h)} h ${f(-n.w)} Z`); }
    case 'ellipse': return withFill(ellipsePath(d));
    case 'cloud': return withFill(cloudPath(d));
    case 'shape': return withFill(shapePath(d));
    case 'polygon': return withFill(poly(d.points ?? [], true));
    case 'measure_area': return { stroke: poly(d.points ?? [], true), fill: poly(d.points ?? [], true), fillOpacity: d.fillOpacity ?? 0.15, fillColor: d.fill, width: w };
    case 'callout': return { stroke: d.a ? seg(d.a, [d.x!, d.y!]) : undefined, fill: d.a ? arrowHead([d.x!, d.y!], d.a, 9) : undefined, width: w };
    default: return { width: w };
  }
}

/** Label text shown with a markup (measurements, stamps, text, weld numbers). */
export function labelOf(m: Pick<Markup, 'kind' | 'data'>): string | null {
  const d = m.data;
  if ((m.kind === 'measure_length' || m.kind === 'dimension') && d.a && d.b) {
    const pts = dist(d.a, d.b);
    if (m.kind === 'dimension' && d.text) return d.text;
    return d.scale ? `${(pts * d.scale).toFixed(2)} ${d.unit ?? ''}`.trim() : `${pts.toFixed(0)} pt (set scale)`;
  }
  if (m.kind === 'measure_area' && d.points?.length) {
    const a = polyArea(d.points);
    return d.scale ? `${(a * d.scale * d.scale).toFixed(2)} ${d.unit ?? ''}²` : `${a.toFixed(0)} pt² (set scale)`;
  }
  if (m.kind === 'text' || m.kind === 'callout' || m.kind === 'textbox' || m.kind === 'shape') return d.text ?? (m.kind === 'shape' && d.shape === 'motor' ? 'M' : null);
  if (m.kind === 'stamp') return d.label ?? '';
  if (m.kind === 'signature') return d.text ?? '';
  return null;
}
/** Where a label sits (top-left), in points. */
export function labelAt(m: Pick<Markup, 'kind' | 'data'>): Pt | null {
  const d = m.data;
  if ((m.kind === 'measure_length' || m.kind === 'dimension') && d.a && d.b) return [(d.a[0] + d.b[0]) / 2 + 4, (d.a[1] + d.b[1]) / 2 - 14];
  if (m.kind === 'measure_area' && d.points?.length) {
    const cx = d.points.reduce((s, p) => s + p[0], 0) / d.points.length, cy = d.points.reduce((s, p) => s + p[1], 0) / d.points.length; return [cx - 20, cy - 6];
  }
  if ((m.kind === 'textbox' || m.kind === 'shape') && d.w != null) { const n = norm(d); return [n.x + 6, n.y + 6]; }
  if (d.x != null && d.y != null) return [d.x, d.y];
  return null;
}

/** Bounding box (points) for hit-testing, selection and moving. */
export function bbox(m: Pick<Markup, 'kind' | 'data'>) {
  const d = m.data; const pts: Pt[] = [];
  if (d.points) pts.push(...d.points);
  if (d.a) pts.push(d.a); if (d.b) pts.push(d.b);
  if (d.x != null && d.y != null) {
    pts.push([d.x, d.y]);
    if (d.w != null && d.h != null) pts.push([d.x + d.w, d.y + d.h]);
    else { const t = labelOf(m) ?? ''; const sz = d.size ?? 12; pts.push([d.x + Math.max(40, t.length * sz * 0.55) + 16, d.y + (m.kind === 'stamp' ? 46 : sz + 10)]); }
  }
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function moved(d: MarkupData, dx: number, dy: number): MarkupData {
  const mv = (p: Pt): Pt => [p[0] + dx, p[1] + dy];
  return { ...d, points: d.points?.map(mv), a: d.a && mv(d.a), b: d.b && mv(d.b), x: d.x != null ? d.x + dx : d.x, y: d.y != null ? d.y + dy : d.y };
}
export const dashArray = (d: MarkupData) => (d.dash === 'dashed' ? [8, 5] : d.dash === 'dotted' ? [1.5, 4] : undefined);
export const fontCss = (d: MarkupData) => (d.font === 'Times' ? 'Times New Roman, Times, serif' : d.font === 'Courier' ? 'Courier New, Courier, monospace' : 'Helvetica, Arial, sans-serif');
