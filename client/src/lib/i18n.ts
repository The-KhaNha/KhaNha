import { createContext, useCallback, useContext } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { logger } from './logger';
import { safeJSONStorage } from './safeStorage';

/*
 * Staff-section translation. English text is the key (`t('Mark Ready')`), so English needs no catalog and a string
 * without a Hindi entry shows as written. Only the staff routes provide a language (components/LangGate), so a
 * customer page, and any shared component on it, is English whatever this device saved.
 */

export type Lang = 'en' | 'hi';
export type Vars = Record<string, string | number>;
export type Translate = (key: string, vars?: Vars) => string;

const isLang = (value: unknown): value is Lang => value === 'en' || value === 'hi';

/**
 * Fills `{name}` from `vars`. One pass with a replacer function, so a value is never read again: a store called "{n}"
 * or "$&" lands as typed. A placeholder with no variable stays visible.
 */
export function interpolate(key: string, vars?: Vars): string {
  if (!vars) return key;
  return key.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : whole,
  );
}

/** Marks text a pure rules file returns for a component to translate with `t(text)`; the coverage test reads it. */
export const tr = (key: string): string => key;

/** This device's choice for the staff section. Storage may be blocked or hold anything: the answer is then English. */
export const LANG_KEY = 'fp_lang';

interface LangState {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

export const useLang = create<LangState>()(
  persist(
    (set) => ({
      lang: 'en',
      setLang: (lang) => set({ lang }),
    }),
    {
      name: LANG_KEY,
      storage: safeJSONStorage(),
      partialize: (state) => ({ lang: state.lang }),
      merge: (saved, current) => {
        const lang = (saved as { lang?: unknown } | null | undefined)?.lang;
        return { ...current, lang: isLang(lang) ? lang : 'en' };
      },
    },
  ),
);

type Catalog = Readonly<Record<string, string>>;

let hindi: Catalog | null = null;

/**
 * Loads the Hindi chunk (its own file, fetched only for Hindi). True when `lang` can be shown; false, never a throw,
 * when the chunk cannot be fetched: the caller shows English and the saved choice stays for the next visit.
 */
export async function loadCatalog(lang: Lang): Promise<boolean> {
  if (lang === 'en' || hindi) return true;
  try {
    hindi = (await import('../i18n/hi')).default;
    return true;
  } catch {
    logger.warn('Language catalog failed to load', { lang });
    return false;
  }
}

/** True when `lang` can be shown right now, with nothing left to fetch: LangGate skips its placeholder then. */
export const isCatalogLoaded = (lang: Lang): boolean => lang === 'en' || hindi !== null;

export function translate(lang: Lang, key: string, vars?: Vars): string {
  const found = lang === 'hi' && hindi && Object.hasOwn(hindi, key) ? hindi[key] : undefined;
  return interpolate(found ?? key, vars);
}

/** The language in force below this point. Default English: only LangGate (the staff routes) provides another. */
export const LangContext = createContext<Lang>('en');

/** `t` for the language in force; its identity changes only with the language, so memoised cards stay memoised. */
export function useT(): Translate {
  const lang = useContext(LangContext);
  return useCallback<Translate>((key, vars) => translate(lang, key, vars), [lang]);
}
