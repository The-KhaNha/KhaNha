import { createContext, useCallback, useContext, useEffect, useState } from 'react';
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
export const LANG_KEY = 'khanha_lang';

interface LangState {
  lang: Lang;
  /** Choosing a language, the saved one again included: that tap is also the retry after a failed load. */
  setLang: (lang: Lang) => void;
  /** How many times a language was chosen this session. Not saved. */
  asked: number;
  /** How many catalog loads have finished, in success or failure. Not saved: everyone who shows the language reads it. */
  settled: number;
  /**
   * Loads that failed in a row since the last one that worked. Not saved. A second failure is the sign that asking
   * again will not help (a browser keeps a failed import cached): LangSwitch then offers a page reload.
   */
  failures: number;
}

export const useLang = create<LangState>()(
  persist(
    (set) => ({
      lang: 'en',
      setLang: (lang) => set((s) => ({ lang, asked: s.asked + 1 })),
      asked: 0,
      settled: 0,
      failures: 0,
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
/** The fetch in flight, shared: the shell and a page ask for the same chunk at once, and a failure is one failure. */
let loading: Promise<boolean> | null = null;

/**
 * Loads the Hindi chunk (its own file, fetched only for Hindi). True when `lang` can be shown; false, never a throw,
 * when the chunk cannot be fetched: the caller shows English and the saved choice stays for the next visit.
 */
export function loadCatalog(lang: Lang): Promise<boolean> {
  if (lang === 'en' || hindi) return Promise.resolve(true);
  loading ??= (async () => {
    let loaded = false;
    try {
      hindi = (await import('../i18n/hi')).default;
      loaded = true;
    } catch {
      logger.warn('Language catalog failed to load', { lang });
    } finally {
      loading = null;
      // Every screen that shows the language re-renders together, whatever mounted when.
      useLang.setState((s) => ({
        settled: s.settled + 1,
        failures: loaded ? 0 : s.failures + 1,
      }));
    }
    return loaded;
  })();
  return loading;
}

/** True when `lang` can be shown right now, with nothing left to fetch: LangGate skips its placeholder then. */
export const isCatalogLoaded = (lang: Lang): boolean => lang === 'en' || hindi !== null;

export function translate(lang: Lang, key: string, vars?: Vars): string {
  const found = lang === 'hi' && hindi && Object.hasOwn(hindi, key) ? hindi[key] : undefined;
  return interpolate(found ?? key, vars);
}

/** The language in force below this point. Default English: only LangGate (the staff routes) provides another. */
export const LangContext = createContext<Lang>('en');

/**
 * `lang` for an element drawn outside the page's own wrapper (a dialog portalled into document.body): context crosses a
 * portal, the DOM does not, so a screen reader and the `:lang(hi)` type rule only know it from the attribute itself.
 */
export function useLangAttr(): 'hi' | undefined {
  return useContext(LangContext) === 'hi' ? 'hi' : undefined;
}

/** `t` for the language in force; its identity changes only with the language, so memoised cards stay memoised. */
export function useT(): Translate {
  const lang = useContext(LangContext);
  return useCallback<Translate>((key, vars) => translate(lang, key, vars), [lang]);
}

/**
 * The language to show now, and whether the page must wait for it. It is the saved choice once its catalog is here,
 * and English before that and when the catalog cannot load (the next switch or visit tries again). Not enabled (a
 * customer page) is English and fetches nothing. `pending` is true only on a first visit with a catalog still to
 * fetch: a page already showing never waits, so a switch cannot unmount it.
 */
/**
 * The longest a first visit waits for the Hindi chunk before showing the page in English (it turns Hindi if the chunk
 * lands later). A presentation constant: a chunk that neither arrives nor fails must not hold the board, and the
 * switch inside it, behind a placeholder.
 */
export const CATALOG_WAIT_MS = 4000;

export function useEffectiveLang(enabled = true): { lang: Lang; pending: boolean } {
  const saved = useLang((s) => s.lang);
  const asked = useLang((s) => s.asked);
  const settled = useLang((s) => s.settled);
  const wanted: Lang = enabled ? saved : 'en';
  const ready = isCatalogLoaded(wanted);
  const [bootedReady] = useState(ready);
  // What had already finished when this screen mounted: a load that finishes after it is the one it waits for.
  const [settledAtMount] = useState(settled);
  // Once this screen has shown its page (or stopped waiting), it never goes back to the placeholder: a later switch
  // before the chunk lands would otherwise unmount a half-filled form.
  const [shown, setShown] = useState(bootedReady);
  const pending = !shown && !ready && settled === settledAtMount;
  if (!pending && !shown) setShown(true);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setShown(true), CATALOG_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);

  // Fetches when it is not here, and again after each choice (`asked`): tapping the saved language retries a failed load.
  useEffect(() => {
    if (!ready) void loadCatalog(wanted);
  }, [wanted, ready, asked]);

  return {
    lang: ready ? wanted : 'en',
    pending,
  };
}
