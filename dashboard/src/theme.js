// Light or dark. The choice is kept in this browser; index.html applies it before the page is drawn.
import { useState } from 'react';

export function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'light');
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('pr.theme', next); } catch { /* private window: lasts until it is closed */ }
    setTheme(next);
  };
  return [theme, toggle];
}
