import { ui } from './ui-state';

const KEY = 'tempo2.theme';
const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function currentlyDark(): boolean {
  const t = document.documentElement.getAttribute('data-theme');
  return t ? t === 'dark' : !!mq?.matches;
}

export function initTheme(): void {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch {
    /* storage unavailable: follow the system */
  }
  ui.set({ dark: currentlyDark() });
  mq?.addEventListener?.('change', () => ui.set({ dark: currentlyDark() }));
}

export function toggleTheme(): void {
  const next = currentlyDark() ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
  ui.set({ dark: next === 'dark' });
}
