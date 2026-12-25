import { useCallback, useState } from 'react';
import { fetchStoreRuns } from '../../services/preOrders';
import { useResource } from '../../lib/useResource';
import { useConfig } from '../config/useConfig';

/** The board's pre-order runs, polled with the board; off (never asked) unless the store takes pre-orders. */
export function useOrderRuns(storeId: string | undefined, enabled: boolean) {
  const { polling } = useConfig();
  const fetcher = useCallback(() => fetchStoreRuns(storeId ?? ''), [storeId]);
  const { data, error, reload, updatedAt } = useResource(fetcher, {
    key: `order-runs:${storeId}`,
    pollInterval: () => polling.staffBoardMs,
    enabled: enabled && storeId !== undefined,
  });
  // A retry clears `error` at once and keeps the old runs: the failure stands until a read succeeds (`updatedAt`
  // moves), or the board would drop its cutoff fallback and a batch's failure message meanwhile.
  const [failure, setFailure] = useState({ error, storeId, updatedAt });
  if (error && error !== failure.error) setFailure({ error, storeId, updatedAt });
  const standing =
    failure.storeId === storeId && failure.updatedAt === updatedAt ? failure.error : null;
  return { data, error: error ?? standing, reload };
}
