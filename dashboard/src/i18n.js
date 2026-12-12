// Dashboard language: English, Hindi or Kannada. Kept in this browser, like the theme.
// t('English text') gives the text in the chosen language; anything not in the list below stays English.
// The Hindi and Kannada lines are DRAFTS for staff screens only (never sent to farmers) and need a
// native speaker to check them before the finale. The farmers' WhatsApp messages are in data/sentences.json.
import { useSyncExternalStore } from 'react';
import { HI, KN } from './i18n-words.js';

export const LANGS = [['en', 'English'], ['hi', 'हिन्दी'], ['kn', 'ಕನ್ನಡ']];
const WORDS = { hi: HI, kn: KN };
const KEY = 'pr.lang';

let lang = (() => {
  try {
    const saved = localStorage.getItem(KEY);
    return LANGS.some(([k]) => k === saved) ? saved : 'en';
  } catch {
    return 'en';
  }
})();
document.documentElement.lang = lang;
const listeners = new Set();

export function setLang(next) {
  lang = next;
  document.documentElement.lang = next;
  try { localStorage.setItem(KEY, next); } catch { /* private window: lasts until it is closed */ }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The chosen language code ('en', 'hi' or 'kn'); the component re-draws when it changes. */
export const useLang = () => useSyncExternalStore(subscribe, () => lang);

/** translate('Open cases', { n: 3 }): fills {n}-style places in the chosen language's text. */
export function translate(text, vars, code = lang) {
  const out = (code !== 'en' && WORDS[code]?.[text]) || text;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : out;
}

/** Locale for dates in the chosen language. */
export const dateLocale = () => ({ hi: 'hi-IN', kn: 'kn-IN' }[lang] ?? 'en-IN');

/** const t = useT(); t('Cases') */
export function useT() {
  const code = useLang();
  return (text, vars) => translate(text, vars, code);
}
