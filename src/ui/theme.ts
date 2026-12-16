import { byId } from './dom';

export type ThemePref = 'system' | 'light' | 'dark';

const THEME_KEY = 'df-theme';
const LIGHT_BAR = '#ffffff';
const DARK_BAR = '#1b1c20';

/** Anything unknown (old values, hand edits) falls back to following the system. */
export function parseThemePref(raw: string | null): ThemePref {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): 'light' | 'dark' {
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
}

const darkQuery = (): MediaQueryList | null =>
  typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

let pref: ThemePref = 'system';

function readPref(): ThemePref {
  try {
    return parseThemePref(localStorage.getItem(THEME_KEY));
  } catch (err) {
    console.warn('Could not read the saved theme', err);
    return 'system';
  }
}

function apply(): void {
  const root = document.documentElement;
  // "System" sets no attribute, so the CSS media query decides before any script runs (no flash).
  if (pref === 'system') delete root.dataset.theme;
  else root.dataset.theme = pref;
  const dark = resolveTheme(pref, darkQuery()?.matches ?? false) === 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? DARK_BAR : LIGHT_BAR);
  for (const p of ['system', 'light', 'dark'] as const) {
    const b = document.getElementById(`th-${p}`);
    if (b) {
      b.className = p === pref ? 'on' : '';
      b.setAttribute('aria-pressed', String(p === pref));
    }
  }
}

export function setTheme(next: ThemePref): void {
  pref = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (err) {
    console.warn('Could not remember the theme', err);
  }
  apply();
}

export function initTheme(): void {
  pref = readPref();
  apply();
  darkQuery()?.addEventListener('change', () => {
    if (pref === 'system') apply();
  });
  for (const p of ['system', 'light', 'dark'] as const) byId(`th-${p}`).onclick = () => setTheme(p);
}
