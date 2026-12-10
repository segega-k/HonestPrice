/**
 * Light / dark color theme. Stored in localStorage; until the user picks one, follows the system setting.
 * Applied as <html data-theme="…">: all colors in styles.css come from CSS variables switched by it.
 */
export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'honestprice.theme';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let current: Theme = initialTheme();
apply(current); // at import time, before the first render: no light flash

function apply(theme: Theme) {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
}

export const getTheme = (): Theme => current;

export function setTheme(theme: Theme) {
  current = theme;
  apply(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* storage unavailable */
  }
}
