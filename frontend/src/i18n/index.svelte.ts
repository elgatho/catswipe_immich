import { deck } from './deck';
import { app } from './app';

export type Locale = 'pl' | 'en';
/** Każdy słownik: te same klucze w obu językach. Parametry w postaci {nazwa}. */
export type Dictionary = Record<Locale, Record<string, string>>;

const KEY = 'catswipe.locale';

function initial(): Locale {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'pl' || saved === 'en') return saved;
  } catch { /* brak pamięci przeglądarki */ }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('pl') ? 'pl' : 'en';
}

export const i18n = $state({ locale: initial() });

export function setLocale(locale: Locale): void {
  i18n.locale = locale;
  try { localStorage.setItem(KEY, locale); } catch { /* jw. */ }
  document.documentElement.lang = locale;
}

export function t(key: string, params: Record<string, string | number> = {}): string {
  const text = deck[i18n.locale][key] ?? app[i18n.locale][key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''));
}
