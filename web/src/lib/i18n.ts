import { useSyncExternalStore } from 'react';
import { en } from '../i18n/en';
import { fr, type Dict } from '../i18n/fr';

/**
 * Small in-house i18n: two typed dictionaries (`i18n/fr.ts` defines the shape, `i18n/en.ts` must match it),
 * a module-level current language and a `useT()` hook. Selection order: `?lang=en|fr` in the URL,
 * then localStorage, then English.
 */
export type Lang = 'en' | 'fr';
export type { Dict };

export const LANGS: readonly Lang[] = ['en', 'fr'];
export const DEFAULT_LANG: Lang = 'en';

const DICTS: Record<Lang, Dict> = { en, fr };
const STORAGE_KEY = 'agentcard.lang';
const DATE_LOCALES: Record<Lang, string> = { en: 'en-GB', fr: 'fr-FR' };

const isLang = (v: unknown): v is Lang => v === 'en' || v === 'fr';

function langFromUrl(): Lang | undefined {
  try {
    const q = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    return isLang(q) ? q : undefined;
  } catch {
    return undefined;
  }
}

function langFromStorage(): Lang | undefined {
  try {
    const s = window.localStorage.getItem(STORAGE_KEY);
    return isLang(s) ? s : undefined;
  } catch {
    return undefined; // storage unavailable (private mode, blocked): fall back to the default
  }
}

function applyToDocument(lang: Lang): void {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

let current: Lang = typeof window === 'undefined' ? DEFAULT_LANG : (langFromUrl() ?? langFromStorage() ?? DEFAULT_LANG);
applyToDocument(current);

const listeners = new Set<() => void>();

export const getLang = (): Lang => current;

/** Current dictionary, for code outside React components (formatters, error labels). */
export const tr = (): Dict => DICTS[current];

/** BCP 47 locale used for dates in the current language. */
export const dateLocale = (): string => DATE_LOCALES[current];

export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  applyToDocument(lang);
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
  try {
    // Keep an explicit ?lang= in sync, otherwise it would override the choice on reload.
    const url = new URL(window.location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', lang);
      window.history.replaceState(window.history.state, '', url);
    }
  } catch {
    /* history unavailable */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Current language; re-renders the component when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, () => DEFAULT_LANG);
}

/** Current dictionary; re-renders the component when the language changes. */
export function useT(): Dict {
  return DICTS[useLang()];
}
