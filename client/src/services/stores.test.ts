import { afterEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX } from '../lib/useResource';
import { PREFETCH_FRESH_MS, prefetchForPath } from './stores';

describe('prefetchForPath', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ignores a malformed store ref instead of throwing before the app mounts', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(() => prefetchForPath('/s/%/menu')).not.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('the one-café campus', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });
  // The prefetches live in the module: a fresh one per test.
  const fresh = async () => {
    vi.resetModules();
    return import('./stores');
  };
  const saveList = (slugs: string[]) =>
    localStorage.setItem(
      `${CACHE_PREFIX}stores`,
      JSON.stringify({ stores: slugs.map((slug) => ({ slug })), banner: [] }),
    );

  it("starts the café's own read with the list when the saved list has one café", async () => {
    saveList(['campus-cafe']);
    const fetchSpy = vi.fn(async (_url: string) => json({ store: { slug: 'campus-cafe' } }));
    vi.stubGlobal('fetch', fetchSpy);
    const { prefetchForPath, fetchStoreByRef } = await fresh();
    prefetchForPath('/');
    const urls = fetchSpy.mock.calls.map(([url]) => String(url));
    expect(urls).toEqual(['/api/stores', '/api/stores/campus-cafe']);
    await fetchStoreByRef('campus-cafe');
    expect(fetchSpy).toHaveBeenCalledTimes(2); // taken, not asked again
  });

  it('reads only the list when the saved list has several cafés', async () => {
    const fetchSpy = vi.fn(async (_url: string) => json({ stores: [], banner: [] }));
    vi.stubGlobal('fetch', fetchSpy);
    saveList(['a', 'b']);
    const { prefetchForPath } = await fresh();
    prefetchForPath('/');
    expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual(['/api/stores']);
  });

  it.each(['{}', '{"stores":null}', '{"stores":"x"}'])(
    'starts only the list, without throwing before the app mounts, when the saved list is %s',
    async (saved) => {
      localStorage.setItem(`${CACHE_PREFIX}stores`, saved);
      const fetchSpy = vi.fn(async (_url: string) => json({ stores: [], banner: [] }));
      vi.stubGlobal('fetch', fetchSpy);
      const { prefetchForPath } = await fresh();
      expect(() => prefetchForPath('/')).not.toThrow();
      expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual(['/api/stores']);
    },
  );

  it('never hands out a prefetch older than its freshness: a later visit asks the server again', async () => {
    vi.useFakeTimers();
    saveList(['late-cafe']);
    const fetchSpy = vi.fn(async (_url: string) => json({ store: { slug: 'late-cafe' } }));
    vi.stubGlobal('fetch', fetchSpy);
    const { prefetchForPath, fetchStoreByRef } = await fresh();
    prefetchForPath('/');
    vi.advanceTimersByTime(PREFETCH_FRESH_MS);
    await fetchStoreByRef('late-cafe');
    expect(
      fetchSpy.mock.calls.filter(([url]) => String(url) === '/api/stores/late-cafe'),
    ).toHaveLength(2);
  });
});
