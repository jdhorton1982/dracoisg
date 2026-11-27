// Company document colours. An admin picks a preset or two colours of their own
// (header and accent); the rest of the palette (gradient end, panels, table head
// row, total rows) is worked out from those two so every combination reads well.
export interface DocColors { preset?: string; header?: string; accent?: string }
export interface DocPalette {
  headerTop: string; headerBottom: string; accent: string; accentDark: string; panel: string; panelEdge: string; headRow: string; totalRow: string;
}

export const PRESETS: { key: string; label: string; header: string; accent: string }[] = [
  { key: 'draco', label: 'Draco navy', header: '#1d3a8a', accent: '#3b4fd0' },
  { key: 'steel', label: 'Steel blue', header: '#0c4a6e', accent: '#0284c7' },
  { key: 'graphite', label: 'Graphite', header: '#2b3038', accent: '#4b5563' },
  { key: 'forest', label: 'Forest', header: '#14532d', accent: '#15803d' },
  { key: 'crimson', label: 'Crimson', header: '#7f1d1d', accent: '#b91c1c' },
  { key: 'oilfield', label: 'Oilfield orange', header: '#431407', accent: '#ea580c' },
  { key: 'gold', label: 'Black & gold', header: '#1c1917', accent: '#b45309' },
  { key: 'teal', label: 'Teal', header: '#134e4a', accent: '#0d9488' },
  { key: 'plum', label: 'Plum', header: '#3b0764', accent: '#7c3aed' },
];

const HEX = /^#[0-9a-f]{6}$/i;
const toRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** Blend a toward b by t (0..1). */
export const mix = (a: string, b: string, t: number) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const luminance = (h: string) => { const [r, g, b] = toRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); };

/** Resolve stored settings to colours, falling back to Draco navy. */
export function resolveColors(c: DocColors | null | undefined) {
  const pre = PRESETS.find((p) => p.key === c?.preset);
  let header = pre?.header ?? (c?.header && HEX.test(c.header) ? c.header : PRESETS[0].header);
  let accent = pre?.accent ?? (c?.accent && HEX.test(c.accent) ? c.accent : PRESETS[0].accent);
  // White header text and the accent on white paper must both stay readable.
  while (contrast(header, '#ffffff') < 4.5) header = mix(header, '#000000', 0.12);
  while (contrast(accent, '#ffffff') < 3) accent = mix(accent, '#000000', 0.1);
  return { header, accent };
}

export function palette(c: DocColors | null | undefined): DocPalette {
  const { header, accent } = resolveColors(c);
  return {
    headerTop: header, headerBottom: mix(header, '#000000', 0.45), accent, accentDark: mix(accent, '#000000', 0.35),
    panel: mix(accent, '#ffffff', 0.95), panelEdge: mix(accent, '#ffffff', 0.86), headRow: mix(accent, '#ffffff', 0.91), totalRow: mix(accent, '#ffffff', 0.92),
  };
}
