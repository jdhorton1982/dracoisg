export type Theme = 'glass' | 'light';
const KEY = 'draco-theme';

function read(): Theme {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'glass'; } catch { return 'glass'; }
}

export function applyTheme(t: Theme = read()) {
  document.documentElement.classList.toggle('theme-glass', t === 'glass');
}

export function getTheme(): Theme { return read(); }

export function setTheme(t: Theme) {
  try { localStorage.setItem(KEY, t); } catch { /* storage blocked: theme lasts this visit */ }
  applyTheme(t);
}
