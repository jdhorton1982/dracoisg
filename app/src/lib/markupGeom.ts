// Markup geometry in PDF points (page at scale 1, origin top-left, y down).
// The same SVG paths draw the on-screen overlay and the flattened PDF
// (pdf-lib drawSvgPath), so printed output matches the screen.
import type { Markup, MarkupData, MarkupKind, Pt } from './docs';

export const STAMPS = ['APPROVED', 'APPROVED AS NOTED', 'REVISE & RESUBMIT', 'REJECTED', 'REVIEWED', 'AS-BUILT', 'FOR CONSTRUCTION', 'VOID'];
export const COLORS = ['#e5251f', '#1f6feb', '#16a34a', '#d97706', '#9333ea', '#111111'];
export const KIND_LABEL: Record<MarkupKind, string> = { pen: 'Pen', highlight: 'Highlight', text: 'Text', callout: 'Callout', cloud: 'Cloud',
  arrow: 'Arrow', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', measure_length: 'Length', measure_area: 'Area',
  stamp: 'Stamp', signature: 'Signature', note: 'Note' };

const f = (n: number) => Math.round(n * 100) / 100;
export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export function polyArea(p: Pt[]) { let s = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; }
export const norm = (d: MarkupData) => {
  const x = d.w! < 0 ? d.x! + d.w! : d.x!, y = d.h! < 0 ? d.y! + d.h! : d.y!;
  return { x, y, w: Math.abs(d.w!), h: Math.abs(d.h!) };
};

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
const line = (a: Pt, b: Pt) => `M ${f(a[0])} ${f(a[1])} L ${f(b[0])} ${f(b[1])}`;
const poly = (p: Pt[], close: boolean) => p.length ? `M ${p.map((q) => `${f(q[0])} ${f(q[1])}`).join(' L ')}${close ? ' Z' : ''}` : '';
const ticks = (a: Pt, b: Pt, s = 6) => {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2, dx = Math.cos(ang) * s, dy = Math.sin(ang) * s;
  return `M ${f(a[0] - dx)} ${f(a[1] - dy)} L ${f(a[0] + dx)} ${f(a[1] + dy)} M ${f(b[0] - dx)} ${f(b[1] - dy)} L ${f(b[0] + dx)} ${f(b[1] + dy)}`;
};

/** Stroke path (and optional filled path) for a markup. Text-bearing kinds also return a label box. */
export function shape(m: Pick<Markup, 'kind' | 'data'>): { stroke?: string; fill?: string; fillOpacity?: number; width: number } {
  const d = m.data, w = d.width ?? 2;
  switch (m.kind) {
    case 'pen': return { stroke: poly(d.points ?? [], false), width: w };
    case 'highlight': return { stroke: poly(d.points ?? [], false), width: d.width ?? 14 };
    case 'line': return { stroke: line(d.a!, d.b!), width: w };
    case 'arrow': return { stroke: line(d.a!, d.b!), fill: arrowHead(d.a!, d.b!, 8 + w * 2), width: w };
    case 'measure_length': return { stroke: `${line(d.a!, d.b!)} ${ticks(d.a!, d.b!)}`, width: w };
    case 'rect': { const n = norm(d); return { stroke: `M ${f(n.x)} ${f(n.y)} h ${f(n.w)} v ${f(n.h)} h ${f(-n.w)} Z`, width: w }; }
    case 'ellipse': return { stroke: ellipsePath(d), width: w };
    case 'cloud': return { stroke: cloudPath(d), width: w };
    case 'polygon': return { stroke: poly(d.points ?? [], true), width: w };
    case 'measure_area': return { stroke: poly(d.points ?? [], true), fill: poly(d.points ?? [], true), fillOpacity: 0.15, width: w };
    case 'callout': return { stroke: d.a ? line(d.a, [d.x!, d.y!]) : undefined, fill: d.a ? arrowHead([d.x!, d.y!], d.a, 9) : undefined, width: w };
    default: return { width: w };
  }
}

/** Label text shown with a markup (measurements, stamps, text). */
export function labelOf(m: Pick<Markup, 'kind' | 'data'>): string | null {
  const d = m.data;
  if (m.kind === 'measure_length' && d.a && d.b) {
    const pts = dist(d.a, d.b);
    return d.scale ? `${(pts * d.scale).toFixed(2)} ${d.unit ?? ''}`.trim() : `${pts.toFixed(0)} pt (set scale)`;
  }
  if (m.kind === 'measure_area' && d.points?.length) {
    const a = polyArea(d.points);
    return d.scale ? `${(a * d.scale * d.scale).toFixed(2)} ${d.unit ?? ''}²` : `${a.toFixed(0)} pt² (set scale)`;
  }
  if (m.kind === 'text' || m.kind === 'callout') return d.text ?? '';
  if (m.kind === 'stamp') return d.label ?? '';
  if (m.kind === 'signature') return d.text ?? '';
  return null;
}
/** Where a label sits (top-left), in points. */
export function labelAt(m: Pick<Markup, 'kind' | 'data'>): Pt | null {
  const d = m.data;
  if (m.kind === 'measure_length' && d.a && d.b) return [(d.a[0] + d.b[0]) / 2 + 4, (d.a[1] + d.b[1]) / 2 - 14];
  if (m.kind === 'measure_area' && d.points?.length) {
    const cx = d.points.reduce((s, p) => s + p[0], 0) / d.points.length, cy = d.points.reduce((s, p) => s + p[1], 0) / d.points.length; return [cx - 20, cy - 6];
  }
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
