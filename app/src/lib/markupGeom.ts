// Markup geometry in PDF points (page at scale 1, origin top-left, y down).
// The same SVG paths draw the on-screen overlay and the flattened PDF
// (pdf-lib drawSvgPath), so printed output matches the screen.
//
// Shapes follow Visio / Bluebeam; piping symbols, weld marks and iso snapping
// follow IsoSketch's conventions (bowtie valves with stem and handwheel,
// flanges as two faces wider than the pipe, a tick per butt weld, FW tag for
// field welds), drawn along the direction the user drags.
import type { Markup, MarkupData, MarkupKind, Pt } from './docs';

export const STAMPS = ['APPROVED', 'APPROVED AS NOTED', 'REVISE & RESUBMIT', 'REJECTED', 'REVIEWED', 'AS-BUILT', 'FOR CONSTRUCTION', 'VOID'];
export const COLORS = ['#e5251f', '#1f6feb', '#16a34a', '#d97706', '#9333ea', '#111111', '#ffffff'];
export const FONTS = ['Helvetica', 'Times', 'Courier'] as const;
export const KIND_LABEL: Record<MarkupKind, string> = { pen: 'Pen', highlight: 'Highlight', text: 'Text', callout: 'Callout', cloud: 'Cloud',
  arrow: 'Arrow', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', measure_length: 'Length', measure_area: 'Area',
  stamp: 'Stamp', signature: 'Signature', note: 'Note', shape: 'Shape', textbox: 'Text box', dimension: 'Dimension', pipe: 'Pipe run',
  symbol: 'Symbol', weld: 'Weld' };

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

/** IsoSketch piping symbols (names match IsoSketch's symbol library). */
export const SYMBOLS: { key: string; label: string; group: string }[] = [
  { key: 'valveGate', label: 'Gate valve', group: 'Valves' }, { key: 'valveGlobe', label: 'Globe valve', group: 'Valves' },
  { key: 'valveBall', label: 'Ball valve', group: 'Valves' }, { key: 'valvePlug', label: 'Plug valve', group: 'Valves' },
  { key: 'valveCheck', label: 'Check valve', group: 'Valves' }, { key: 'valveBfly', label: 'Butterfly valve', group: 'Valves' },
  { key: 'valveNeedle', label: 'Needle valve', group: 'Valves' }, { key: 'valveRelief', label: 'Relief / PSV', group: 'Valves' },
  { key: 'valveControl', label: 'Control valve', group: 'Valves' },
  { key: 'flangeWn', label: 'Flange pair', group: 'Fittings' }, { key: 'flangeBl', label: 'Blind flange', group: 'Fittings' },
  { key: 'specBlind', label: 'Spectacle blind', group: 'Fittings' }, { key: 'redCon', label: 'Reducer, concentric', group: 'Fittings' },
  { key: 'redEcc', label: 'Reducer, eccentric', group: 'Fittings' }, { key: 'capBw', label: 'Cap', group: 'Fittings' },
  { key: 'union', label: 'Union', group: 'Fittings' }, { key: 'coupling', label: 'Coupling', group: 'Fittings' },
  { key: 'tee', label: 'Tee (branch)', group: 'Fittings' }, { key: 'weldolet', label: 'Weldolet / olet', group: 'Fittings' },
  { key: 'strainerY', label: 'Y-strainer', group: 'Fittings' }, { key: 'orificeFl', label: 'Orifice flange', group: 'Fittings' },
  { key: 'buttWeld', label: 'Butt weld tick', group: 'Joints' }, { key: 'thd', label: 'Threaded joint', group: 'Joints' },
  { key: 'sw', label: 'Socket weld', group: 'Joints' },
  { key: 'supRest', label: 'Support: rest', group: 'Supports' }, { key: 'supGuide', label: 'Support: guide', group: 'Supports' },
  { key: 'supAnchor', label: 'Support: anchor', group: 'Supports' }, { key: 'supShoe', label: 'Support: shoe', group: 'Supports' },
  { key: 'supHanger', label: 'Support: hanger', group: 'Supports' },
  { key: 'flowArrow', label: 'Flow arrow', group: 'Other' }, { key: 'breakLine', label: 'Break line', group: 'Other' },
];

const f = (n: number) => Math.round(n * 100) / 100;
export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export function polyArea(p: Pt[]) { let s = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; s += x1 * y2 - x2 * y1; } return Math.abs(s) / 2; }
export const norm = (d: MarkupData) => {
  const x = d.w! < 0 ? d.x! + d.w! : d.x!, y = d.h! < 0 ? d.y! + d.h! : d.y!;
  return { x, y, w: Math.abs(d.w!), h: Math.abs(d.h!) };
};

// ------------------------------------------------------------- iso snapping
const ISO = [0, 30, 90, 150, 180, 210, 270, 330].map((d) => (d * Math.PI) / 180);
/** Snap b so a→b runs along an isometric axis (30°, 90°, 150° and opposites; 0° too). */
export function isoSnap(a: Pt, b: Pt): Pt {
  const len = dist(a, b); if (len < 1) return b;
  const ang = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
  let best = ISO[0], bd = 9;
  for (const t of ISO) { const d = Math.abs(Math.atan2(Math.sin(ang - t), Math.cos(ang - t))); if (d < bd) { bd = d; best = t; } }
  return [a[0] + Math.cos(best) * len, a[1] - Math.sin(best) * len];
}
/** Unit vectors along a run and across it. In iso mode "across" is the other iso axis, so symbols lean like IsoSketch's. */
function frame(a: Pt, b: Pt, iso?: boolean) {
  const L = dist(a, b) || 1, s: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  let u: Pt = [-s[1], s[0]];
  if (iso) {
    const axes: Pt[] = [[Math.cos(Math.PI / 6), -Math.sin(Math.PI / 6)], [Math.cos(5 * Math.PI / 6), -Math.sin(5 * Math.PI / 6)], [0, -1]];
    const pick = axes.filter((v) => Math.abs(v[0] * s[0] + v[1] * s[1]) < 0.95);
    if (pick.length) { const v = pick.find((x) => Math.abs(x[1]) > 0.9) ?? pick[0]; u = v; }
  }
  return { s, u, L };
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

// ---------------------------------------------------------- piping symbols
/** IsoSketch-style symbol between a and b (the drag). Returns stroke and filled paths. */
function symbolPaths(d: MarkupData): { stroke: string; fill: string } {
  const a = d.a!, b = d.b!, fr = frame(a, b, d.iso), c: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const half = Math.max(4, fr.L / 2), r = Math.max(4, Math.min(half * 0.85, 24));
  const st: string[] = [], fl: string[] = [];
  const bowtie = (h = half) => { st.push(poly([P(c, fr, -h, -r), P(c, fr, -h, r), c], true), poly([P(c, fr, h, -r), P(c, fr, h, r), c], true)); };
  const stem = (wheel: boolean) => { const tip = P(c, fr, 0, -r * 2.1); st.push(seg(c, tip)); if (wheel) st.push(seg(P(tip, fr, -r * 0.95, 0), P(tip, fr, r * 0.95, 0))); return tip; };
  const lever = () => { const tip = P(c, fr, 0, -r * 2.1); st.push(seg(tip, P(tip, fr, r * 1.6, 0))); };
  const faces = (at: Pt, gap: number, k = 1.25) => { st.push(seg(P(at, fr, -gap, -r * k), P(at, fr, -gap, r * k)), seg(P(at, fr, gap, -r * k), P(at, fr, gap, r * k))); };
  switch (d.symbol) {
    case 'valveGate': bowtie(); stem(true); break;
    case 'valveGlobe': bowtie(); st.push(circ(c, r * 0.5)); stem(true); break;
    case 'valveBall': bowtie(); st.push(circ(c, r * 0.55)); stem(false); lever(); break;
    case 'valvePlug': bowtie(); fl.push(poly([P(c, fr, -r * 0.35, -r * 0.5), P(c, fr, r * 0.35, -r * 0.5), P(c, fr, r * 0.35, r * 0.5), P(c, fr, -r * 0.35, r * 0.5)], true)); stem(false); lever(); break;
    case 'valveCheck': bowtie(); st.push(seg(P(c, fr, -half, r * 1.1), P(c, fr, half, -r * 1.1))); fl.push(poly([P(c, fr, half, -r), P(c, fr, half, r), c], true)); break;
    case 'valveBfly': st.push(seg(P(c, fr, -half * 0.5, -r), P(c, fr, -half * 0.5, r)), seg(P(c, fr, half * 0.5, -r), P(c, fr, half * 0.5, r)), seg(P(c, fr, -half * 0.5, r * 0.8), P(c, fr, half * 0.5, -r * 0.8))); stem(false); lever(); break;
    case 'valveNeedle': bowtie(); { const tip = stem(false); st.push(poly([P(tip, fr, -r * 0.3, 0), P(tip, fr, r * 0.3, 0), P(tip, fr, 0, r * 0.5)], true)); } break;
    case 'valveRelief': st.push(poly([P(c, fr, -half, -r), P(c, fr, -half, r), c], true), poly([c, P(c, fr, -r, -half), P(c, fr, r, -half)], true)); { const tip = P(c, fr, 0, -half - r); st.push(seg(P(c, fr, 0, -half), tip)); fl.push(arrowHead(P(c, fr, 0, -half), tip, r * 0.6)); } break;
    case 'valveControl': bowtie(); { const tip = P(c, fr, 0, -r * 1.8); st.push(seg(c, tip)); st.push(`${M(P(tip, fr, -r, 0))} A ${f(r)} ${f(r * 0.8)} 0 0 1 ${f(P(tip, fr, r, 0)[0])} ${f(P(tip, fr, r, 0)[1])} Z`); } break;
    case 'flangeWn': faces(c, r * 0.22); break;
    case 'flangeBl': faces(c, r * 0.22); st.push(seg(P(c, fr, r * 0.22, -r * 1.25), P(c, fr, r * 0.22, r * 1.25))); fl.push(poly([P(c, fr, r * 0.22, -r * 1.25), P(c, fr, r * 0.5, -r * 1.25), P(c, fr, r * 0.5, r * 1.25), P(c, fr, r * 0.22, r * 1.25)], true)); break;
    case 'specBlind': faces(c, r * 0.22); st.push(circ(P(c, fr, 0, -r * 1.9), r * 0.55), seg(P(c, fr, 0, -r * 1.25), P(c, fr, 0, -r * 1.35))); fl.push(circ(c, r * 0.3)); break;
    case 'orificeFl': faces(c, r * 0.3); st.push(seg(P(c, fr, 0, -r * 1.25), P(c, fr, 0, -r * 2)), seg(P(c, fr, -r * 0.3, -r * 2), P(c, fr, r * 0.3, -r * 2))); break;
    case 'redCon': st.push(poly([P(c, fr, -half, -r), P(c, fr, half, -r * 0.55), P(c, fr, half, r * 0.55), P(c, fr, -half, r)], true)); break;
    case 'redEcc': st.push(poly([P(c, fr, -half, -r), P(c, fr, half, -r), P(c, fr, half, r * 0.1), P(c, fr, -half, r)], true)); break;
    case 'capBw': st.push(`${M(P(c, fr, 0, -r))} A ${f(r * 0.6)} ${f(r)} 0 0 1 ${f(P(c, fr, 0, r)[0])} ${f(P(c, fr, 0, r)[1])}`, seg(P(c, fr, -half, 0), c)); break;
    case 'union': st.push(seg(P(c, fr, -r * 0.3, -r), P(c, fr, -r * 0.3, r)), seg(P(c, fr, r * 0.3, -r), P(c, fr, r * 0.3, r)), seg(P(c, fr, 0, -r * 0.7), P(c, fr, 0, r * 0.7))); break;
    case 'coupling': st.push(poly([P(c, fr, -r * 0.6, -r * 0.8), P(c, fr, r * 0.6, -r * 0.8), P(c, fr, r * 0.6, r * 0.8), P(c, fr, -r * 0.6, r * 0.8)], true)); break;
    case 'tee': st.push(seg(P(c, fr, -half, 0), P(c, fr, half, 0)), seg(c, P(c, fr, 0, -half))); fl.push(circ(c, Math.max(1.5, r * 0.15))); break;
    case 'weldolet': st.push(poly([P(c, fr, -r * 0.7, 0), P(c, fr, -r * 0.4, -r), P(c, fr, r * 0.4, -r), P(c, fr, r * 0.7, 0)], false), seg(P(c, fr, 0, -r), P(c, fr, 0, -half - r))); break;
    case 'strainerY': st.push(seg(P(c, fr, -half, 0), P(c, fr, half, 0)), poly([P(c, fr, -r * 0.3, 0), P(c, fr, r * 0.6, r * 1.5), P(c, fr, r * 1.2, r * 1.2), P(c, fr, r * 0.5, 0)], false)); break;
    case 'buttWeld': st.push(seg(P(c, fr, 0, -r * 0.85), P(c, fr, 0, r * 0.85))); break;
    case 'thd': st.push(seg(P(c, fr, -r * 0.28, -r * 0.85), P(c, fr, -r * 0.28, r * 0.85)), seg(P(c, fr, r * 0.28, -r * 0.85), P(c, fr, r * 0.28, r * 0.85))); break;
    case 'sw': st.push(seg(P(c, fr, 0, -r * 0.85), P(c, fr, 0, r * 0.85)), seg(P(c, fr, r * 0.4, -r * 0.5), P(c, fr, r * 0.4, r * 0.5))); break;
    case 'supRest': st.push(poly([P(c, fr, 0, r * 0.3), P(c, fr, -r * 0.8, r * 1.4), P(c, fr, r * 0.8, r * 1.4)], true)); break;
    case 'supGuide': st.push(seg(P(c, fr, -r, -r * 0.6), P(c, fr, r, -r * 0.6)), seg(P(c, fr, -r, r * 0.6), P(c, fr, r, r * 0.6))); break;
    case 'supAnchor': st.push(seg(P(c, fr, -r, -r), P(c, fr, r, r)), seg(P(c, fr, -r, r), P(c, fr, r, -r)), circ(c, r * 0.9)); break;
    case 'supShoe': st.push(poly([P(c, fr, -r, r * 0.4), P(c, fr, r, r * 0.4), P(c, fr, r * 0.7, r * 1.1), P(c, fr, -r * 0.7, r * 1.1)], true)); break;
    case 'supHanger': st.push(seg(c, P(c, fr, 0, -r * 2.2)), seg(P(c, fr, -r * 0.6, -r * 2.2), P(c, fr, r * 0.6, -r * 2.2)), `${M(P(c, fr, -r * 0.6, 0))} A ${f(r * 0.6)} ${f(r * 0.6)} 0 0 0 ${f(P(c, fr, r * 0.6, 0)[0])} ${f(P(c, fr, r * 0.6, 0)[1])}`); break;
    case 'flowArrow': st.push(seg(P(c, fr, -half, 0), P(c, fr, half, 0))); fl.push(arrowHead(P(c, fr, -half, 0), P(c, fr, half, 0), r * 0.9)); break;
    case 'breakLine': st.push(poly([P(c, fr, -half, 0), P(c, fr, -r * 0.3, 0), P(c, fr, -r * 0.1, -r * 0.8), P(c, fr, r * 0.1, r * 0.8), P(c, fr, r * 0.3, 0), P(c, fr, half, 0)], false)); break;
    default: bowtie();
  }
  return { stroke: st.join(' '), fill: fl.join(' ') };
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
    case 'pipe': return { stroke: poly(d.points ?? [], false), width: d.width ?? 3 };
    case 'symbol': { const s = symbolPaths(d); return { stroke: s.stroke, fill: s.fill || undefined, width: d.width ?? 1.5 }; }
    case 'weld': { const c: Pt = [d.x!, d.y!], r = 4; return d.field ? { stroke: circ(c, r + 1), fill: circ(c, r * 0.6), width: 1.5 } : { fill: circ(c, r), width: 1 }; }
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
  if (m.kind === 'text' || m.kind === 'callout' || m.kind === 'textbox' || m.kind === 'shape' || m.kind === 'pipe') return d.text ?? (m.kind === 'shape' && d.shape === 'motor' ? 'M' : null);
  if (m.kind === 'stamp') return d.label ?? '';
  if (m.kind === 'signature') return d.text ?? '';
  if (m.kind === 'weld') return `${d.label ?? ''}${d.field ? ' FW' : ''}`;
  if (m.kind === 'symbol') return d.text ?? null;
  return null;
}
/** Where a label sits (top-left), in points. */
export function labelAt(m: Pick<Markup, 'kind' | 'data'>): Pt | null {
  const d = m.data;
  if ((m.kind === 'measure_length' || m.kind === 'dimension') && d.a && d.b) return [(d.a[0] + d.b[0]) / 2 + 4, (d.a[1] + d.b[1]) / 2 - 14];
  if (m.kind === 'measure_area' && d.points?.length) {
    const cx = d.points.reduce((s, p) => s + p[0], 0) / d.points.length, cy = d.points.reduce((s, p) => s + p[1], 0) / d.points.length; return [cx - 20, cy - 6];
  }
  if (m.kind === 'pipe' && d.points?.length) { const [p, q] = [d.points[0], d.points[1] ?? d.points[0]]; return [(p[0] + q[0]) / 2 + 4, (p[1] + q[1]) / 2 - 14]; }
  if (m.kind === 'symbol' && d.a && d.b) return [(d.a[0] + d.b[0]) / 2 + 10, (d.a[1] + d.b[1]) / 2 + 8];
  if (m.kind === 'weld') return [d.x! + 6, d.y! - 16];
  if ((m.kind === 'textbox' || m.kind === 'shape') && d.w != null) { const n = norm(d); return [n.x + 6, n.y + 6]; }
  if (d.x != null && d.y != null) return [d.x, d.y];
  return null;
}

/** Bounding box (points) for hit-testing, selection and moving. */
export function bbox(m: Pick<Markup, 'kind' | 'data'>) {
  const d = m.data; const pts: Pt[] = [];
  if (d.points) pts.push(...d.points);
  if (d.a) pts.push(d.a); if (d.b) pts.push(d.b);
  if (m.kind === 'symbol' && d.a && d.b) { const r = Math.min(dist(d.a, d.b) / 2 * 0.85, 24) * 2.4; pts.push([d.a[0] - r, d.a[1] - r], [d.b[0] + r, d.b[1] + r]); }
  if (d.x != null && d.y != null) {
    pts.push([d.x, d.y]);
    if (d.w != null && d.h != null) pts.push([d.x + d.w, d.y + d.h]);
    else if (m.kind === 'weld') pts.push([d.x - 6, d.y - 18], [d.x + 50, d.y + 6]);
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
/** Next weld number on this revision (W-1, W-2 …). */
export function nextWeld(all: Pick<Markup, 'kind' | 'data'>[]) {
  const n = all.filter((m) => m.kind === 'weld').reduce((mx, m) => Math.max(mx, parseInt(String(m.data.label ?? '').replace(/\D+/g, ''), 10) || 0), 0);
  return `W-${n + 1}`;
}
