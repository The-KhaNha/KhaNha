import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/api', () => ({ ApiError: class ApiError extends Error {} }));

const { CACHE_PREFIX, clearPersistedCache, dropOldCacheVersions, useResource } =
  await import('./useResource');
const { ApiError } = await import('../services/api');

const CACHE = `${CACHE_PREFIX}menu`;

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Fake timers: runs timers and microtasks inside act, so no test waits on the wall clock.
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

// A read the test settles by hand, in the order it chooses.
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useResource persist', () => {
  afterEach(() => localStorage.clear());

  it('renders the cached copy at once, then replaces and re-caches it with the fetch', async () => {
    localStorage.setItem(CACHE, JSON.stringify({ items: ['old'] }));
    let resolve!: (value: { items: string[] }) => void;
    const fetcher = () => new Promise<{ items: string[] }>((r) => (resolve = r));

    const { result } = renderHook(() => useResource(fetcher, { key: 'menu', persist: true }));
    expect(result.current).toMatchObject({ data: { items: ['old'] }, isLoading: false });

    resolve({ items: ['new'] });
    await waitFor(() => expect(result.current.data).toEqual({ items: ['new'] }));
    expect(JSON.parse(localStorage.getItem(CACHE)!)).toEqual({ items: ['new'] });
  });

  it('ignores a corrupt cache entry and loads normally', async () => {
    localStorage.setItem(CACHE, '{not json');
    const { result } = renderHook(() =>
      useResource(async () => ({ items: ['fresh'] }), { key: 'menu', persist: true }),
    );
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ items: ['fresh'] }));
  });

  it('never touches storage without persist', async () => {
    localStorage.setItem(CACHE, JSON.stringify({ items: ['old'] }));
    const { result } = renderHook(() =>
      useResource(async () => ({ items: ['fresh'] }), { key: 'menu' }),
    );
    expect(result.current).toMatchObject({ data: null, isLoading: true });
    await waitFor(() => expect(result.current.data).toEqual({ items: ['fresh'] }));
    expect(JSON.parse(localStorage.getItem(CACHE)!)).toEqual({ items: ['old'] });
  });
});

describe('useResource polling', () => {
  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden; // restore jsdom's own getter
    vi.useRealTimers();
  });

  it('pauses while the tab is hidden and resumes with an immediate fetch once visible again', async () => {
    vi.useFakeTimers();
    const resolvers: ((value: { n: number }) => void)[] = [];
    const fetcher = vi.fn(() => new Promise<{ n: number }>((r) => resolvers.push(r)));
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'poll', pollInterval: () => 100 }),
    );

    resolvers[0]!({ n: 1 });
    await advance(0);
    expect(result.current.data).toEqual({ n: 1 });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange')); // cancels the pending 100ms poll timer

    await advance(350); // well past when the cancelled poll would otherwise have fired
    expect(fetcher).toHaveBeenCalledTimes(1); // no poll was scheduled while hidden

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange')); // fetcher() runs synchronously inside
    resolvers[1]!({ n: 2 });
    await advance(0);
    expect(result.current.data).toEqual({ n: 2 }); // resumed at once
  });

  // /break, 23 December 2026: every poll handed out a new object, so a 300-order staff board redid its lanes and
  // cards three times every 4 s though nothing had changed (most polls are a 304).
  it('an unchanged poll keeps the same data object; a changed one replaces it', async () => {
    vi.useFakeTimers();
    let n = 1;
    const fetcher = vi.fn(async () => ({ orders: [{ id: 'a', n }] }));
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'board', pollInterval: () => 100 }),
    );
    await advance(0);
    const first = result.current.data;
    const firstAt = result.current.updatedAt;
    await advance(150);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBe(first);
    expect(result.current.updatedAt).not.toBe(firstAt);
    n = 2;
    await advance(150);
    expect(result.current.data).not.toBe(first);
    expect(result.current.data).toEqual({ orders: [{ id: 'a', n: 2 }] });
  });

  // Review of PR 348: a caller that acts on its own reload (checkout syncing the cart after a refused price) needs a
  // new object even when nothing changed; storage is written on every answer, a mutate() since may have left it behind.
  it('an explicit reload hands out a new object, and every answer is stored', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => ({ orders: [{ id: 'a' }] }));
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'board-r', persist: true, pollInterval: () => 100 }),
    );
    await advance(0);
    const first = result.current.data;
    await act(async () => result.current.reload());
    await advance(0);
    expect(result.current.data).not.toBe(first);
    expect(result.current.data).toEqual(first);
    localStorage.clear();
    await advance(150);
    expect(Object.keys(localStorage).some((k) => k.includes('board-r'))).toBe(true);
  });
});

describe('useResource mutate vs. an in-flight fetch', () => {
  it('a local mutate wins over a fetch that was already in flight', async () => {
    const resolvers: ((value: { n: number }) => void)[] = [];
    const fetcher = vi.fn(() => new Promise<{ n: number }>((r) => resolvers.push(r)));
    const { result } = renderHook(() => useResource(fetcher, { key: 'race' }));

    resolvers[0]!({ n: 1 });
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));

    act(() => result.current.mutate((previous) => ({ n: previous.n + 100 })));
    expect(result.current.data).toEqual({ n: 101 });

    // The in-flight fetch resolves after the mutate: it must not overwrite the local change.
    act(() => resolvers[1]!({ n: 2 }));
    await flush();
    expect(result.current.data).toEqual({ n: 101 });
  });
});

describe('useResource AbortError handling', () => {
  it('ignores an AbortError from the fetcher and leaves the previous state alone', async () => {
    const fetcher = vi
      .fn<() => Promise<{ n: number }>>()
      .mockResolvedValueOnce({ n: 1 })
      .mockRejectedValueOnce(new DOMException('The operation was aborted.', 'AbortError'));
    const { result } = renderHook(() => useResource(fetcher, { key: 'abort' }));
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await flush();

    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });
});

describe('useResource key change', () => {
  it('resets state and refetches when the key changes', async () => {
    const fetcher = vi
      .fn<() => Promise<{ n: number }>>()
      .mockResolvedValueOnce({ n: 1 })
      .mockResolvedValueOnce({ n: 2 });
    const { result, rerender } = renderHook(
      ({ key }: { key: string }) => useResource(fetcher, { key }),
      {
        initialProps: { key: 'a' },
      },
    );
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

    rerender({ key: 'b' });
    expect(result.current.data).toBeNull();
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual({ n: 2 }));
  });
});

describe('useResource persist when storage is blocked', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps working and logs the failure once per key, not on every fetch', async () => {
    const { logger } = await import('./logger');
    const debug = vi.spyOn(logger, 'debug').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    let n = 0;
    const { result } = renderHook(() =>
      useResource(async () => ({ n: ++n }), { key: 'blocked', persist: true }),
    );
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toEqual({ n: 2 }));

    const reports = debug.mock.calls.filter(
      ([message]) => message === 'Resource cache unavailable',
    );
    expect(reports).toEqual([['Resource cache unavailable', { key: 'blocked' }]]);
  });
});

describe('useResource polling backoff', () => {
  afterEach(() => vi.useRealTimers());

  it('waits twice as long after each failed poll, up to the cap, and keeps its period again after a success', async () => {
    vi.useFakeTimers();
    const { POLL_BACKOFF } = await import('./useResource');
    const outcomes = ['ok', 'fail', 'fail', 'fail', 'ok', 'ok'];
    const at: number[] = [];
    const fetcher = vi.fn(async () => {
      at.push(Date.now());
      if (outcomes[at.length - 1] === 'fail') throw new ApiError(503, 'UNREACHABLE', 'down');
      return { n: at.length };
    });
    renderHook(() => useResource(fetcher, { key: 'board', pollInterval: () => 4000 }));
    await advance(0);
    await advance(4000 + 8000 + 16000 + 32000 + 4000);
    const gaps = at.slice(1).map((t, i) => t - at[i]!);
    // ok → 4 s → fail → 8 s → fail → 16 s → fail → 32 s → ok → 4 s → ok
    expect(gaps).toEqual([4000, 8000, 16000, 32000, 4000]);
    expect(POLL_BACKOFF.maxMs).toBe(60_000);
  });

  it('never waits longer than the cap', async () => {
    vi.useFakeTimers();
    const at: number[] = [];
    const fetcher = vi.fn(async () => {
      at.push(Date.now());
      if (at.length > 1) throw new ApiError(503, 'UNREACHABLE', 'down');
      return { n: 1 };
    });
    renderHook(() => useResource(fetcher, { key: 'board', pollInterval: () => 4000 }));
    await advance(0);
    await advance(4000 + 8000 + 16000 + 32000 + 60000 + 60000);
    const gaps = at.slice(1).map((t, i) => t - at[i]!);
    expect(gaps).toEqual([4000, 8000, 16000, 32000, 60000, 60000]);
  });
});

describe('useResource persist writes', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('writes nothing when a poll brings back what is already stored', async () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fetcher = vi.fn(async () => ({ n: 1 }));
    renderHook(() => useResource(fetcher, { key: 'menu', persist: true, pollInterval: () => 100 }));
    await advance(0);
    await advance(350);
    expect(fetcher.mock.calls.length).toBeGreaterThan(2);
    expect(setItem.mock.calls.filter(([k]) => k === CACHE)).toHaveLength(1);
  });
});

describe('useResource after 426 CLIENT_OUTDATED', () => {
  afterEach(() => vi.useRealTimers());

  it('stops polling: every retry would be refused until the page reloads', async () => {
    vi.useFakeTimers();
    const { ApiError } = await import('../services/api');
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      if (calls === 1) return { n: 1 };
      throw Object.assign(new ApiError(426, 'CLIENT_OUTDATED', 'outdated'), { status: 426 });
    };
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'orders', pollInterval: () => 5 }),
    );
    await advance(10);
    expect(result.current.error).not.toBeNull();
    const after = calls;
    await advance(40);
    expect(calls).toBe(after);
    expect(result.current.data).toEqual({ n: 1 });
  });
});

// /break (23 Dec): a staff member removed from a store kept the board's three polls running on 403/404 every few
// seconds. Stopping outright left a board that said "retrying" stuck once access came back (review of PR 368).
describe('useResource after 403 / 404', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
  ] as const)(
    'polls only at the backoff ceiling on %s, and back at the normal period once it answers',
    async (status, code) => {
      vi.useFakeTimers();
      const { ApiError } = await import('../services/api');
      const { POLL_BACKOFF } = await import('./useResource');
      let calls = 0;
      let denied = true;
      const fetcher = async () => {
        calls += 1;
        if (calls === 1 || !denied) return { n: calls };
        throw Object.assign(new ApiError(status, code, 'gone'), { status });
      };
      const { result } = renderHook(() =>
        useResource(fetcher, { key: 'board', pollInterval: () => 5 }),
      );
      await advance(10);
      expect(result.current.error?.status).toBe(status);
      const after = calls;
      await advance(40);
      expect(calls).toBe(after);
      denied = false;
      // Nothing more until the ceiling: no poll every 5 ms while access is refused.
      await advance(POLL_BACKOFF.maxMs - 100);
      expect(calls).toBe(after);
      // Then one at the ceiling, which answers, and the normal 5 ms period comes back.
      await advance(150);
      expect(result.current.error).toBeNull();
      expect(calls).toBeGreaterThan(after + 2);
    },
  );
});

describe('dropOldCacheVersions', () => {
  afterEach(() => localStorage.clear());

  it('drops entries an older prefix left behind and keeps the current ones and other keys', () => {
    localStorage.setItem('khanha_cache:v1:menu', '{}');
    localStorage.setItem(CACHE, '{}');
    localStorage.setItem('khanha_cart', '{"lines":[]}');
    dropOldCacheVersions();
    expect(localStorage.getItem('khanha_cache:v1:menu')).toBeNull();
    expect(localStorage.getItem(CACHE)).toBe('{}');
    expect(localStorage.getItem('khanha_cart')).toBe('{"lines":[]}');
  });

  it('drops every old entry even when the browser reorders keys after a removal', () => {
    // A storage whose key order changes on every removal: scanning while removing would skip entries.
    const items = new Map<string, string>();
    for (const n of [1, 2, 3, 4, 5]) items.set(`khanha_cache:v1:k${String(n)}`, '{}');
    items.set('khanha_cart', '[]');
    let order = [...items.keys()];
    const fake = {
      get length() {
        return order.length;
      },
      key: (i: number) => order[i] ?? null,
      removeItem: (key: string) => {
        items.delete(key);
        order = [...items.keys()].reverse();
      },
    };
    vi.stubGlobal('localStorage', fake);
    try {
      dropOldCacheVersions();
    } finally {
      vi.unstubAllGlobals();
    }
    expect([...items.keys()]).toEqual(['khanha_cart']);
  });
});

describe('clearPersistedCache', () => {
  afterEach(() => localStorage.clear());

  it('drops every persisted response and nothing else', () => {
    localStorage.setItem(CACHE, '{}');
    localStorage.setItem(`${CACHE_PREFIX}config`, '{}');
    localStorage.setItem('khanha_cart', '{"lines":[]}');
    clearPersistedCache();
    expect(localStorage.getItem(CACHE)).toBeNull();
    expect(localStorage.getItem(`${CACHE_PREFIX}config`)).toBeNull();
    expect(localStorage.getItem('khanha_cart')).toBe('{"lines":[]}');
  });
});

describe('useResource races', () => {
  afterEach(() => vi.useRealTimers());

  it('a slow fetch of the old key never overwrites the new key', async () => {
    const resolvers: Record<string, (value: { k: string }) => void> = {};
    const { result, rerender } = renderHook(
      ({ k }: { k: string }) =>
        useResource(() => new Promise<{ k: string }>((r) => (resolvers[k] = r)), { key: k }),
      { initialProps: { k: 'one' } },
    );
    rerender({ k: 'two' });
    await waitFor(() => expect(resolvers.two).toBeDefined());

    resolvers.two!({ k: 'two' });
    await waitFor(() => expect(result.current.data).toEqual({ k: 'two' }));
    // The old key's request lands last: it must be dropped.
    await act(async () => {
      resolvers.one!({ k: 'one' });
      await flush();
    });
    expect(result.current.data).toEqual({ k: 'two' });
  });

  it('recovers from an error when reload() succeeds', async () => {
    let fail = true;
    const fetcher = vi.fn(async () => {
      if (fail) throw new Error('down');
      return { ok: true };
    });
    const { result } = renderHook(() => useResource(fetcher, { key: 'retry' }));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.data).toBeNull();

    fail = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toEqual({ ok: true }));
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  // The poll after a resolve is what the cancelled flag stops; result.current is frozen at unmount, so it proves nothing.
  it('unmounting mid-fetch stops polling once that fetch resolves', async () => {
    vi.useFakeTimers();
    let resolve!: (value: { n: number }) => void;
    const fetcher = vi.fn(() => new Promise<{ n: number }>((r) => (resolve = r)));
    const { unmount } = renderHook(() =>
      useResource(fetcher, { key: 'gone', pollInterval: () => 10 }),
    );
    unmount();
    resolve({ n: 1 });
    await advance(100);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

// A network switch (Wi-Fi to mobile data) cuts every request in flight at once (Chromium: ERR_NETWORK_CHANGED). A
// first load cut that fast is tried once more before the error shows, and a failed read comes back by itself when the
// browser is online again (the 2026-12-14 network-switch analysis).
describe('useResource after a network switch', () => {
  // The mocked ApiError above sets no fields, so they are assigned here.
  const failure = (status: number, code: string) =>
    Object.assign(new ApiError(status, code, 'down'), { status, code });
  const cutOff = () => failure(0, 'UNREACHABLE');
  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden; // restore jsdom's own getter
    vi.useRealTimers();
  });

  it('tries a first load cut off at once a second time, without showing an error', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(cutOff())
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useResource(fetcher, { key: 'switch' }));
    await advance(0);
    expect(result.current).toMatchObject({ isLoading: true, error: null });
    await advance(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ data: { ok: true }, error: null, isLoading: false });
  });

  // Hiding the page clears the poll's timer, and a first load waiting on its retry has no poll to start it again: the
  // retry must outlive a trip to Settings to switch on mobile data, or the skeleton stays for good (code review,
  // 2026-12-14).
  it('still tries again when the page is hidden and shown during the wait', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(cutOff())
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useResource(fetcher, { key: 'switch-hidden' }));
    await advance(0);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(500);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ data: { ok: true }, error: null, isLoading: false });
  });

  it('shows the error when the second try is cut off too, and tries no third time', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<() => Promise<{ ok: boolean }>>().mockRejectedValue(cutOff());
    const { result } = renderHook(() => useResource(fetcher, { key: 'switch-twice' }));
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.error).not.toBeNull();
  });

  it('shows a slow failure (a timeout) at once: waiting again would double the wait', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<() => Promise<{ ok: boolean }>>(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(cutOff()), 3000)),
    );
    const { result } = renderHook(() => useResource(fetcher, { key: 'switch-slow' }));
    await advance(3000);
    expect(result.current.error).not.toBeNull();
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('loads again by itself when the browser is back online after a failure', async () => {
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useResource(fetcher, { key: 'online' }));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(result.current.data).toEqual({ ok: true }));
    expect(result.current.error).toBeNull();
  });

  // No data and the retry runs: the error of the failed load must not stay on screen with no sign of progress (code
  // review of the network-switch change).
  it('shows loading and clears the error while the online retry runs with no data', async () => {
    vi.useFakeTimers();
    const retry = deferred<{ ok: boolean }>();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise);
    const { result } = renderHook(() => useResource(fetcher, { key: 'online-loading' }));
    await advance(0);
    expect(result.current).toMatchObject({ isLoading: false, error: expect.anything() });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toMatchObject({ isLoading: true, error: null });
    retry.resolve({ ok: true });
    await advance(0);
    expect(result.current).toMatchObject({ data: { ok: true }, isLoading: false, error: null });
  });

  // With data on screen the recovery stays in the background: the data stays and so does the error, until a read works.
  it('keeps the data and the error while the online retry runs with data', async () => {
    vi.useFakeTimers();
    const retry = deferred<{ ok: boolean }>();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise);
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'online-data', initialData: { ok: false } }),
    );
    await advance(0);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toMatchObject({ data: { ok: false }, isLoading: false });
    expect(result.current.error).not.toBeNull();
    retry.resolve({ ok: true });
    await advance(0);
    expect(result.current).toMatchObject({ data: { ok: true }, error: null });
  });

  // Two reconnects before the first retry settles start two reads, and `failed` stays true until one succeeds, so both
  // pass the online check; the mutation version cannot tell them apart. The older read finishing last must not replace
  // the newer one's result, nor report a stale error over it (code review of the network-switch change).
  it.each([
    { what: 'result', settle: (read: Deferred<{ v: string }>) => read.resolve({ v: 'old' }) },
    { what: 'error', settle: (read: Deferred<{ v: string }>) => read.reject(new Error('offline')) },
  ])(
    'keeps the newer read when an older online retry settles last with its $what',
    async ({ settle }) => {
      vi.useFakeTimers();
      const older = deferred<{ v: string }>();
      const newer = deferred<{ v: string }>();
      const fetcher = vi
        .fn<() => Promise<{ v: string }>>()
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);
      const { result } = renderHook(() => useResource(fetcher, { key: 'online-overlap' }));
      await advance(0);
      act(() => {
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new Event('online'));
      });
      expect(fetcher).toHaveBeenCalledTimes(3);
      newer.resolve({ v: 'new' });
      await advance(0);
      settle(older);
      await advance(0);
      expect(result.current).toMatchObject({ data: { v: 'new' }, error: null });
    },
  );

  // Only a connection that was cut, status 0, is worth a second try: a server that answered (even a 503) was reached.
  it.each([
    { what: 'an unknown error', error: () => failure(0, 'UNKNOWN') },
    { what: 'a server error', error: () => failure(500, 'INTERNAL') },
    { what: 'a 503 the server answered', error: () => failure(503, 'UNREACHABLE') },
  ])('shows $what at once and does not try a second time', async ({ error }) => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(error())
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useResource(fetcher, { key: 'switch-other' }));
    await advance(0);
    expect(result.current.error).not.toBeNull();
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  // The screen already shows data (a saved copy, a poll): a failure then is the existing error path, not a quiet retry.
  it('does not try a second time when the load already has data', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValueOnce(cutOff())
      .mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() =>
      useResource(fetcher, { key: 'switch-data', initialData: { ok: false } }),
    );
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ data: { ok: false } });
    expect(result.current.error).not.toBeNull();
  });

  it('drops a retry that is waiting when the screen goes away', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<() => Promise<{ ok: boolean }>>().mockRejectedValue(cutOff());
    const { unmount } = renderHook(() => useResource(fetcher, { key: 'switch-gone' }));
    await advance(0);
    unmount();
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('plans no retry for a request that failed after the screen went away', async () => {
    vi.useFakeTimers();
    let reject!: (error: Error) => void;
    const fetcher = vi.fn(() => new Promise<{ ok: boolean }>((_resolve, r) => (reject = r)));
    const { unmount } = renderHook(() => useResource(fetcher, { key: 'switch-late' }));
    unmount();
    reject(cutOff());
    await advance(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops listening for the browser coming back online when the screen goes away', async () => {
    const fetcher = vi
      .fn<() => Promise<{ ok: boolean }>>()
      .mockRejectedValue(failure(500, 'INTERNAL'));
    const { result, unmount } = renderHook(() => useResource(fetcher, { key: 'online-gone' }));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    unmount();
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  // Back online loads again only what failed: a refetch of everything on every reconnect would spend people's data, and
  // a build the server refuses (426) is refused again.
  it.each([
    { when: 'nothing failed', fetcher: () => Promise.resolve({ ok: true }) },
    {
      when: 'this build is too old (426)',
      fetcher: () => Promise.reject(failure(426, 'CLIENT_OUTDATED')),
    },
  ])('does not load again when the browser is online and $when', async ({ fetcher: load }) => {
    const fetcher = vi.fn<() => Promise<{ ok: boolean }>>(load);
    const { result } = renderHook(() => useResource(fetcher, { key: 'online-skip' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
