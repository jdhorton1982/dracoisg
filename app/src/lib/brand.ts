// The company's colour scheme across the whole platform. The same two colours
// that set the documents (header + accent, lib/docColors) recolour the app:
// rail, buttons, links, highlights, focus rings and page backgrounds, in each of
// the person's looks (dark glass, light glass, classic). The Draco navy preset
// leaves the app exactly as designed.
import { mix, palette, type DocColors } from './docColors';

const KEY = 'draco-brand';
const STYLE_ID = 'draco-brand-style';
const rgba = (hex: string, a: number) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `rgba(${r}, ${g}, ${b}, ${a})`; };
const isDefault = (c: DocColors | null | undefined) => !c || c.preset === 'draco' || (!c.preset && !c.header && !c.accent);

export interface Brand { header: string; header2: string; accent: string; accentDark: string; accentLight: string }
export function brandOf(c: DocColors | null | undefined): Brand | null {
  if (isDefault(c)) return null;
  const p = palette(c);
  return { header: p.headerTop, header2: p.headerBottom, accent: p.accent, accentDark: p.accentDark, accentLight: mix(p.accent, '#ffffff', 0.62) };
}

export function brandCss(b: Brand) {
  const { header: H, header2: H2, accent: A, accentDark: AD, accentLight: AL } = b;
  const dark = mix(H, '#000000', 0.55), darkRaised = mix(H, '#ffffff', 0.14), darkHover = mix(H, '#ffffff', 0.08);
  return `
:root { --brand-header: ${H}; --brand-header-2: ${H2}; --brand-accent: ${A}; --brand-accent-dark: ${AD}; --brand-accent-light: ${AL}; }
/* Classic */
html:not(.theme-glass):not(.theme-frost) {
  --primary: ${AD}; --primary-soft: ${mix(A, '#ffffff', 0.88)};
  --surface-dark: ${dark}; --surface-dark-raised: ${darkRaised}; --surface-dark-hover: ${darkHover};
  --shadow-tile-hover: 0 10px 24px -12px ${rgba(H, 0.35)};
}
html:not(.theme-glass):not(.theme-frost) .btn.primary, html:not(.theme-glass):not(.theme-frost) .dr-btn--primary { background: ${AD}; border-color: ${AD}; color: #fff; }
/* Light glass */
html.theme-frost {
  --primary: ${A}; --primary-soft: ${rgba(A, 0.12)}; --surface-dark: ${H};
  --line-subtle: ${rgba(H, 0.08)}; --line-control: ${rgba(H, 0.18)}; --line-dashed: ${rgba(H, 0.25)};
  --shadow-lift: 0 10px 30px -14px ${rgba(H, 0.35)}; --shadow-tile-hover: 0 16px 36px -16px ${rgba(H, 0.45)};
}
html.theme-frost, .theme-frost body {
  background:
    radial-gradient(900px 600px at 10% 0%, ${rgba(mix(A, '#ffffff', 0.45), 0.55)}, transparent 60%),
    radial-gradient(900px 700px at 100% 100%, ${rgba(mix(H, '#ffffff', 0.6), 0.5)}, transparent 60%),
    linear-gradient(160deg, ${mix(A, '#ffffff', 0.97)} 0%, ${mix(A, '#ffffff', 0.92)} 50%, ${mix(H, '#ffffff', 0.93)} 100%);
  background-attachment: fixed;
}
.theme-frost .dr-app__rail { background: linear-gradient(180deg, ${H} 0%, ${H2} 100%); box-shadow: 0 18px 40px -18px ${rgba(H2, 0.7)}; }
.theme-frost .btn.primary, .theme-frost .dr-btn--primary { background: linear-gradient(135deg, ${A}, ${AD}); border-color: transparent; color: #fff; }
/* Dark glass */
html.theme-glass { --primary: ${AL}; --primary-soft: ${rgba(AL, 0.16)}; }
html.theme-glass, .theme-glass body {
  background:
    radial-gradient(1200px 700px at 85% -10%, ${rgba(H, 0.9)}, transparent 60%),
    radial-gradient(900px 600px at 0% 100%, ${rgba(A, 0.35)}, transparent 60%),
    linear-gradient(160deg, ${mix(H, '#0b1222', 0.85)} 0%, ${mix(H, '#101828', 0.8)} 45%, ${mix(H, '#13204a', 0.45)} 100%);
  background-attachment: fixed;
}
.theme-glass .dr-app__rail { background: ${rgba(H, 0.28)}; }
/* Shared accents */
.lab-brand { color: ${H}; }
.iso-editor { background: ${mix(H, '#0b1222', 0.8)}; }
.theme-frost .iso-editor { background: ${mix(A, '#ffffff', 0.94)}; }
`;
}

/** Apply (or clear) the scheme now, and remember it so the next page load starts in it. */
export function applyBrand(c: DocColors | null | undefined, remember = true) {
  const b = brandOf(c);
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!b) { el?.remove(); if (remember) try { localStorage.removeItem(KEY); } catch { /* ignore */ } return; }
  if (!el) { el = document.createElement('style'); el.id = STYLE_ID; document.head.appendChild(el); }
  el.textContent = brandCss(b);
  if (remember) try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* ignore */ }
}

/** On start-up, before the company loads: reuse the last scheme so there's no flash of navy. */
export function applySavedBrand() {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Brand | null;
    if (b?.header && b.accent) {
      const el = document.createElement('style'); el.id = STYLE_ID; el.textContent = brandCss(b); document.head.appendChild(el);
    }
  } catch { /* ignore */ }
}
