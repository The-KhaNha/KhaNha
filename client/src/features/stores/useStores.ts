import { useEffect, useMemo, useState } from 'react';
import { fetchStoreByRef, fetchStoreFeatures, fetchStores } from '../../services/stores';
import { useResource } from '../../lib/useResource';
import { readSavedFeatures, saveFeatures } from './savedFeatures';

/**
 * The active stores (the list at `/`) and the platform's banner. Public, so the last answer shows at once on the next
 * visit.
 */
export function useStores(enabled = true) {
  const { data, isLoading, error, reload, updatedAt } = useResource(fetchStores, {
    key: 'stores',
    persist: true,
    enabled,
  });
  return {
    stores: data?.stores ?? null,
    banner: data?.banner,
    isLoading,
    error,
    retry: reload,
    updatedAt,
  };
}

/** One store by slug or id (`/s/:storeSlug`). */
export function useStoreByRef(storeRef: string, pollMs?: number, enabled = true) {
  const { data, isLoading, error, reload, mutate } = useResource(() => fetchStoreByRef(storeRef), {
    key: `store:${storeRef}`,
    persist: true,
    enabled,
    // The staff board polls it: a pause or resume from another device shows up without a reload.
    pollInterval: pollMs ? () => pollMs : undefined,
  });
  return { store: data, isLoading, error, retry: reload, mutate };
}

/**
 * The flags for this store and caller (`GET /api/stores/:storeId/features`). Never in `useResource({ persist })`: it
 * differs per caller and would outlive a sign-out. The last good answer is saved on the device instead
 * (`savedFeatures.ts`, cleared at sign-out) and stands in while the read is loading or fails. With no answer and no
 * saved copy `features` is null: it never falls back to the site-wide flags, so a store limited to some features is
 * not shown the wrong ones. While it fails it asks again every `retryMs` (paused while the tab is hidden).
 */
export function useStoreFeatures(storeId: string | undefined, retryMs?: number) {
  const { data, error, reload } = useResource(() => fetchStoreFeatures(storeId ?? ''), {
    key: `store-features:${storeId ?? ''}`,
    enabled: storeId !== undefined,
  });
  useEffect(() => {
    if (storeId !== undefined && data) saveFeatures(storeId, data);
  }, [storeId, data]);
  const saved = useMemo(() => readSavedFeatures(storeId), [storeId]);
  useEffect(() => {
    if (!error || !retryMs) return;
    const again = () => {
      if (!document.hidden) reload();
    };
    const timer = window.setTimeout(again, retryMs);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [error, retryMs, reload]);
  // The last failure stands until an answer arrives: a retry clears `error` at once, and the board must not flicker
  // back to loading (dropping the outage pause being typed into) every poll. Adjusted during render, not in an effect.
  const [lastFailure, setLastFailure] = useState(error);
  if (error && error !== lastFailure) setLastFailure(error);
  if (!error && data && lastFailure) setLastFailure(null);
  const features = data ?? saved;
  return {
    features,
    /** The read failed and there is nothing to show: the board waits. */
    failed: features === null && lastFailure !== null ? lastFailure : null,
    /** The read failed and the saved copy is in use. */
    usingSaved: data === null && saved !== null && lastFailure !== null,
    retry: reload,
  };
}
