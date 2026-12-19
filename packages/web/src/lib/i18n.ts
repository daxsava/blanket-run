/**
 * Tiny i18n: the English text is the key. `t('Claim')` returns the Hindi translation when the
 * language is Hindi and one exists, otherwise the English. `{name}` placeholders are filled from vars.
 */
import { useSyncExternalStore } from 'react';

export type Lang = 'en' | 'hi';

const hi: Record<string, string> = {};

let lang: Lang = (localStorage.getItem('br.lang') as Lang) ?? 'en';
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang) {
  lang = next;
  localStorage.setItem('br.lang', next);
  document.documentElement.lang = next;
  listeners.forEach((l) => l());
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => lang,
  );
}

export function t(text: string, vars?: Record<string, string | number>): string {
  let out = lang === 'hi' ? (hi[text] ?? text) : text;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
}

export function registerTranslations(lng: Lang, dict: Record<string, string>) {
  if (lng === 'hi') Object.assign(hi, dict);
}
