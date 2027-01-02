import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { logger } from './logger';
import { ApiError } from '../services/api';

interface ResourceState<T> {
  data: T | null;
  /** True only while there is no data yet. */
  isLoading: boolean;
  error: ApiError | null;
  /** Timestamp of the last successful fetch. */
  updatedAt: number | null;
}

interface UseResourceOptions<T> {
  /** Identity of the resource; changing it resets the state and refetches. */
  key: string;
  /** Data to show immediately (e.g. passed through router state). */
  initialData?: T | null;
  /** Return a delay in ms to poll again after a successful fetch, or null to stop. */
  pollInterval?: (data: T) => number | null;
  enabled?: boolean;
  /**
   * Keep the last good result in localStorage and show it at once on the next mount or visit, while it refreshes.
   * Public data only (menu, store): never anything user-specific, which would outlive a sign-out.
   */
  persist?: boolean;
}

interface Resource<T> extends ResourceState<T> {
  reload: () => void;
  mutate: (updater: (previous: T) => T) => void;
}

const CACHE_ROOT = 'khanha_cache:';
// Bump when a persisted response shape changes, so an old cached shape is never rendered by new code. v2: a store
// gained slug, brand, area and address (P2). v3: a store gained cancellationPolicy (P5 PR 04). v4: a store gained etaMinutes (P6 PR 1). v5: the config gained push (P6 PR 3). v6: a menu group gained uncategorised (P7-B PR 01). v7: it lost it again; a blank category is the category "Others" (PR 01b). v8: the config gained the policy page details (P7-B PR 06). v9: an order gained refundPaise and refundPercent, and the config limits gained maxCancellationFeePercent (P5 PR 16-17). v10: a menu gained banner and the stores list became { stores, banner } (P7-B.4). v11: a store gained whatsapp (P7-B.3a). v12: a store gained pickupWindowMinutes (P5 PR 18). v13: a store gained allowOrderNotes, a menu item preorder, an order preorder and its lines note (P7-B.5). v14: a store and a store-list row gained rating, a menu item likedPercent (P7.5). v15: a store-list row gained tags, location and popularity, the config discovery (P12).
export const CACHE_PREFIX = `${CACHE_ROOT}v17:`;
// Keys whose storage failure was already logged: writeCache runs on every successful poll.
const reportedKeys = new Set<string>();

function reportStorageFailure(key: string): void {
  if (reportedKeys.has(key)) return;
  reportedKeys.add(key);
  logger.debug('Resource cache unavailable', { key });
}

/** The persisted copy of `key` (what a `persist` resource renders first), or null: for a prefetch to read ahead. */
export const readPersisted = <T>(key: string): T | null => readCache<T>(key);

function readCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    reportStorageFailure(key);
    return null;
  }
}

function writeCache(key: string, data: unknown): void {
  try {
    // A poll that changed nothing (most staff-board ticks) writes nothing: flash storage on a cheap phone is slow.
    const text = JSON.stringify(data);
    if (localStorage.getItem(CACHE_PREFIX + key) !== text)
      localStorage.setItem(CACHE_PREFIX + key, text);
  } catch {
    // Storage full or blocked (private mode): the cache is only a head start, so carry on without it.
    reportStorageFailure(key);
  }
}

/** Drops one persisted response, so the next visit refetches it (a manager's edit must not hide behind a saved menu). */
export function dropPersisted(key: string): void {
  removeKeys((k) => k === CACHE_PREFIX + key);
}

/** Removes every key that matches. Keys are collected first: removing while scanning can reorder them and skip one. */
function removeKeys(matches: (key: string) => boolean): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null && matches(key)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was persisted either.
  }
}

/**
 * Drops every persisted response. PageBoundary calls it when a render crashes: a malformed response that was cached
 * would otherwise crash every later visit before the fresh fetch could replace it, and Reload could never recover.
 */
export function clearPersistedCache(): void {
  removeKeys((key) => key.startsWith(CACHE_PREFIX));
}

/**
 * Drops what an older CACHE_PREFIX left behind: no code reads it again, so it only fills a small phone's storage. A tab
 * still running the old build loses its head start once (it refetches), by design: no migration for a cache.
 */
export function dropOldCacheVersions(): void {
  removeKeys((key) => key.startsWith(CACHE_ROOT) && !key.startsWith(CACHE_PREFIX));
}
// Once per page load, before any resource reads its cache.
dropOldCacheVersions();

/**
 * A network switch (Wi-Fi to mobile data) cuts every request in flight at once (Chromium: ERR_NETWORK_CHANGED). A first
 * load that failed that fast, unreachable, is tried once more after `delayMs` before its error shows. A slow failure
 * (the request timeout) is not: trying again would double the wait (the 2026-12-14 network-switch analysis).
 */
export const QUICK_RETRY = { fastFailureMs: 2000, delayMs: 1000 };

/**
 * A poll that failed waits twice as long after each failure in a row, up to `maxMs`, and the next success brings back
 * its own period: a flaky link is not asked every 4 seconds, and a screen that is back keeps up again.
 */
export const POLL_BACKOFF = { maxMs: 60 * 1000 };

// Not `isUnreachable`: that also covers a proxy's 502/503 for an API that is down, which a retry a second later will not
// bring back. Only a connection that was cut (status 0) gets it.
function cutOff(error: ApiError): boolean {
  return error.status === 0 && error.code === 'UNREACHABLE';
}

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  return new ApiError(0, 'UNKNOWN', 'Something went wrong.');
}

/**
 * Loads a resource, exposes loading / error / retry, and optionally polls.
 * Polling pauses while the tab is hidden and resumes (with an immediate fetch) when it is visible again.
 * With `persist`, the cached copy renders immediately (stale-while-revalidate) and the fetch replaces it.
 */
export function useResource<T>(
  fetcher: () => Promise<T>,
  { key, initialData = null, pollInterval, enabled = true, persist = false }: UseResourceOptions<T>,
): Resource<T> {
  const [state, setState] = useState<ResourceState<T>>(() => {
    const data = initialData ?? (persist ? readCache<T>(key) : null);
    return { data, isLoading: data === null, error: null, updatedAt: null };
  });
  const [nonce, setNonce] = useState(0);

  const fetcherRef = useRef(fetcher);
  const pollRef = useRef(pollInterval);
  // Layout effects run before the fetch effect below, so a fetch or poll always uses the latest callbacks.
  useLayoutEffect(() => {
    fetcherRef.current = fetcher;
    pollRef.current = pollInterval;
  });
  const dataRef = useRef<T | null>(state.data);
  const lastKey = useRef(key);
  // Bumped by mutate(): a fetch that started before the latest local change must not overwrite it.
  const version = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    if (lastKey.current !== key) {
      lastKey.current = key;
      const cached = persist ? readCache<T>(key) : null;
      dataRef.current = cached;
      setState({ data: cached, isLoading: cached === null, error: null, updatedAt: null });
    }

    let cancelled = false;
    let outdated = false;
    let failed = false;
    let retried = false;
    // Failed polls in a row, for the backoff.
    let failures = 0;
    // The last answer was 403/404: this account may no longer see it. Polled at the backoff's ceiling until it can.
    let denied = false;
    // Reads overlap (two reconnects before the first settles, a poll still in flight when the tab is shown again) and
    // the mutation version cannot tell them apart: only the latest started read may write a result, an error or the
    // next poll, so an older one finishing last never replaces a newer one.
    let latestRun = 0;
    let timer: number | undefined;
    // The quick retry's own timer: hiding the page clears the poll's, and a first load waiting on this has no poll to
    // start it again, so it would sit on its skeleton for good.
    let retryTimer: number | undefined;

    const schedule = () => {
      const data = dataRef.current;
      if (data === null || !pollRef.current || document.hidden) return;
      const period = pollRef.current(data);
      if (period === null) return;
      const delay = denied
        ? Math.max(period, POLL_BACKOFF.maxMs)
        : failures === 0
          ? period
          : Math.min(period * 2 ** failures, Math.max(period, POLL_BACKOFF.maxMs));
      timer = window.setTimeout(() => void run(true), delay);
    };

    const run = async (fromPoll = false) => {
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      const startedAt = version.current;
      const began = Date.now();
      const thisRun = ++latestRun;
      try {
        const data = await fetcherRef.current();
        if (cancelled || thisRun !== latestRun) return;
        failed = false;
        retried = false;
        failures = 0;
        denied = false;
        if (startedAt === version.current) {
          // An answer equal to what is shown keeps its object: a poll that changed nothing (most of them, a 304) must
          // not hand every memo and card new data to work through again (/break, 23 December 2026: three ~120 ms long
          // tasks every 4 s on a 300-order staff board at 4x CPU). One JSON pass costs far less than that.
          // ponytail: JSON equality, as both come from the same serializer; a structural diff if key order ever varies.
          // Only a poll: an explicit reload() hands out a new object, for callers that act on the reload itself (checkout
          // syncing the cart after a refused price, review of PR 348).
          const unchanged =
            fromPoll &&
            dataRef.current !== null &&
            JSON.stringify(dataRef.current) === JSON.stringify(data);
          // Stored either way: a mutate() since may have left storage behind the confirmed data.
          if (persist) writeCache(key, data);
          if (unchanged) {
            setState((s) => ({ ...s, isLoading: false, error: null, updatedAt: Date.now() }));
          } else {
            dataRef.current = data;
            setState({ data, isLoading: false, error: null, updatedAt: Date.now() });
          }
        }
      } catch (err) {
        if (cancelled || thisRun !== latestRun) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const apiError = toApiError(err);
        if (
          dataRef.current === null &&
          !retried &&
          cutOff(apiError) &&
          Date.now() - began < QUICK_RETRY.fastFailureMs
        ) {
          retried = true;
          retryTimer = window.setTimeout(() => void run(), QUICK_RETRY.delayMs);
          return;
        }
        failed = true;
        failures += 1;
        setState((s) => ({ ...s, isLoading: false, error: apiError }));
        // 426: this build is too old and every retry would be refused. Stop polling until the page reloads;
        // otherwise a screen with data (no ErrorState) would keep asking every few seconds.
        if (apiError.status === 426) {
          outdated = true;
          return;
        }
        // 403/404: this account may no longer see it (a staff member removed from the store, an order gone). Asking
        // every few seconds changes nothing (/break, 23 December 2026: the board's three polls ran on until the 401
        // signed the person out), but stopping would leave a board that says "retrying" stuck if access comes back
        // (review of PR 368). Ask once a backoff ceiling instead; the next success brings the normal period back.
        if (apiError.status === 403 || apiError.status === 404) denied = true;
      }
      schedule();
    };

    const onVisibility = () => {
      window.clearTimeout(timer);
      if (!document.hidden && !outdated && dataRef.current !== null && pollRef.current) void run();
    };

    // Back online after a failure: load again without waiting for a tap (or for the next poll, if any). With no data
    // the retry shows its progress like reload() does; with data it recovers in the background, error left in place.
    const onOnline = () => {
      if (!failed || outdated) return;
      if (dataRef.current === null) setState((s) => ({ ...s, isLoading: true, error: null }));
      void run();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    void run();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [key, nonce, enabled, persist]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, isLoading: s.data === null, error: null }));
    setNonce((n) => n + 1);
  }, []);

  const mutate = useCallback((updater: (previous: T) => T) => {
    if (dataRef.current === null) return;
    version.current += 1;
    setState((s) => {
      if (s.data === null) return s;
      const data = updater(s.data);
      dataRef.current = data;
      return { ...s, data };
    });
  }, []);

  return { ...state, reload, mutate };
}
