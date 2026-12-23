import { createElement, type ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LangContext,
  interpolate,
  loadCatalog,
  tr,
  translate,
  useEffectiveLang,
  useLang,
  useT,
  type Lang,
} from './i18n';

vi.mock('../i18n/hi', () => ({
  default: { Save: 'सहेजें', 'Hello {name}': 'नमस्ते {name}' },
}));

const inLang = (lang: Lang) => ({
  wrapper: ({ children }: { children: ReactNode }) =>
    createElement(LangContext.Provider, { value: lang }, children),
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('interpolate', () => {
  it('returns the key itself when there are no variables', () => {
    expect(interpolate('Start Preparing')).toBe('Start Preparing');
  });

  it('fills {name} from the variables, numbers included', () => {
    expect(interpolate('{n} min ago', { n: 5 })).toBe('5 min ago');
  });

  it('keeps a placeholder whose variable is missing', () => {
    expect(interpolate('Hello {name}', {})).toBe('Hello {name}');
  });

  it('never re-reads a value: a store called {n} or $& goes in verbatim', () => {
    expect(interpolate('{a} {n}', { a: '{n}', n: 1 })).toBe('{n} 1');
    expect(interpolate('x {n}', { n: '$&' })).toBe('x $&');
    expect(interpolate('x {n}', { n: '$1' })).toBe('x $1');
  });
});

describe('tr', () => {
  it('returns its key unchanged: it only marks the text for translation', () => {
    expect(tr('Mark Ready')).toBe('Mark Ready');
  });
});

describe('useT with the Hindi catalog loaded', () => {
  it('translates under hi, keeps English under en and outside any provider', async () => {
    expect(await loadCatalog('hi')).toBe(true);
    expect(renderHook(() => useT()('Save'), inLang('hi')).result.current).toBe('सहेजें');
    expect(renderHook(() => useT()('Save'), inLang('en')).result.current).toBe('Save');
    expect(renderHook(() => useT()('Save')).result.current).toBe('Save');
  });

  it('fills variables into the Hindi text', async () => {
    await loadCatalog('hi');
    expect(translate('hi', 'Hello {name}', { name: 'Asha' })).toBe('नमस्ते Asha');
  });

  it('falls back to the English key when the catalog has no entry, even for an Object.prototype name', async () => {
    await loadCatalog('hi');
    expect(translate('hi', 'Not in the catalog')).toBe('Not in the catalog');
    expect(translate('hi', 'constructor')).toBe('constructor');
    expect(translate('hi', 'toString')).toBe('toString');
  });

  it('hands out a stable function while the language does not change', () => {
    const { result, rerender } = renderHook(() => useT(), inLang('hi'));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

describe('loadCatalog', () => {
  it('needs nothing for English', async () => {
    vi.resetModules();
    const fresh = await import('./i18n');
    expect(await fresh.loadCatalog('en')).toBe(true);
  });

  it('says whether a language can be shown now without waiting, so a page can skip its placeholder', async () => {
    vi.resetModules();
    const fresh = await import('./i18n');
    expect(fresh.isCatalogLoaded('en')).toBe(true);
    expect(fresh.isCatalogLoaded('hi')).toBe(false);
    await fresh.loadCatalog('hi');
    expect(fresh.isCatalogLoaded('hi')).toBe(true);
  });

  it('answers false, never throws, when the chunk cannot load; Hindi then renders as English', async () => {
    vi.resetModules();
    vi.doMock('../i18n/hi', () => {
      throw new Error('chunk failed');
    });
    const fresh = await import('./i18n');
    expect(await fresh.loadCatalog('hi')).toBe(false);
    expect(fresh.translate('hi', 'Save')).toBe('Save');
  });
});

describe('useLang (the saved choice, key khanha_lang)', () => {
  async function freshStore() {
    vi.resetModules();
    return (await import('./i18n')).useLang;
  }

  it('starts in English with nothing saved', async () => {
    expect((await freshStore()).getState().lang).toBe('en');
  });

  it('writes the choice and reads it back after a reload', async () => {
    (await freshStore()).getState().setLang('hi');
    expect(JSON.parse(localStorage.getItem('khanha_lang') ?? '{}')).toMatchObject({
      state: { lang: 'hi' },
    });
    expect((await freshStore()).getState().lang).toBe('hi');
  });

  it.each([
    ['an unknown language', JSON.stringify({ state: { lang: 'fr' }, version: 0 })],
    ['a wrong type', JSON.stringify({ state: { lang: 7 }, version: 0 })],
    ['a bare string', JSON.stringify('hi')],
    ['no state', JSON.stringify({ version: 0 })],
    ['text that is not JSON', 'hi{{'],
  ])('reads %s as English', async (_name, saved) => {
    localStorage.setItem('khanha_lang', saved);
    expect((await freshStore()).getState().lang).toBe('en');
  });

  it('stays in English, without throwing, when storage refuses every read and write', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const store = await freshStore();
    expect(store.getState().lang).toBe('en');
    expect(() => store.getState().setLang('hi')).not.toThrow();
    expect(store.getState().lang).toBe('hi');
  });
});

describe('useEffectiveLang (what the shell shows around the staff pages)', () => {
  afterEach(() => useLang.setState({ lang: 'en' }));

  it('is English where it is not enabled, whatever this device saved', async () => {
    await loadCatalog('hi');
    useLang.setState({ lang: 'hi' });
    expect(renderHook(() => useEffectiveLang(false).lang).result.current).toBe('en');
  });

  it('follows the saved choice where it is enabled, once the catalog is here', async () => {
    await loadCatalog('hi');
    useLang.setState({ lang: 'hi' });
    expect(renderHook(() => useEffectiveLang(true).lang).result.current).toBe('hi');
    useLang.setState({ lang: 'en' });
    expect(renderHook(() => useEffectiveLang(true).lang).result.current).toBe('en');
  });
});
