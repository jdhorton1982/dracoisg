// 'light' is the Classic theme (no class); 'glass' is dark glass; 'frost' is light glass.
export type Theme = 'glass' | 'frost' | 'light';
export const THEMES: { id: Theme; label: string }[] = [
  { id: 'glass', label: 'Dark glass' },
  { id: 'frost', label: 'Light glass' },
  { id: 'light', label: 'Classic' },
];
const KEY = 'draco-theme';

function read(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'frost' ? v : 'glass';
  } catch { return 'glass'; }
}

export function applyTheme(t: Theme = read()) {
  const c = document.documentElement.classList;
  c.toggle('theme-glass', t === 'glass');
  c.toggle('theme-frost', t === 'frost');
}

export function getTheme(): Theme { return read(); }

export function nextTheme(t: Theme): Theme {
  const i = THEMES.findIndex((x) => x.id === t);
  return THEMES[(i + 1) % THEMES.length]!.id;
}

export function setTheme(t: Theme) {
  try { localStorage.setItem(KEY, t); } catch { /* storage blocked: theme lasts this visit */ }
  applyTheme(t);
}
