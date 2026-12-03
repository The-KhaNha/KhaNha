import { fetchStoreByRef, fetchStoreFeatures, fetchStores } from '../../services/stores';
import { useResource } from '../../lib/useResource';

/** The active stores (the list at `/`). Public, so the last answer shows at once on the next visit. */
export function useStores(enabled = true) {
  const { data, isLoading, error, reload, updatedAt } = useResource(fetchStores, {
    key: 'stores',
    persist: true,
    enabled,
  });
  return { stores: data, isLoading, error, retry: reload, updatedAt };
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
 * The flags for this store and caller (`GET /api/stores/:storeId/features`). Never persisted: it differs per caller
 * and would outlive a sign-out. `siteWide` (the caller's `useConfig().features`, passed in so the page mounts one config
 * read, not two) stands in while it loads or if it fails.
 */
export function useStoreFeatures(
  storeId: string | undefined,
  siteWide: Record<string, boolean>,
): Record<string, boolean> {
  const { data } = useResource(() => fetchStoreFeatures(storeId ?? ''), {
    key: `store-features:${storeId ?? ''}`,
    enabled: storeId !== undefined,
  });
  return data ?? siteWide;
}
