import { useCallback } from 'react';
import { useConfig } from '../config/useConfig';
import { fetchStoreDisplay } from '../../services/stores';
import { useResource } from '../../lib/useResource';

/**
 * The READY tokens of one store for its counter screen, polled at the staff board's interval (a site setting): the
 * screen shows what the board does. The API's ready and collect moves clear its short cache, so a change shows on the
 * next poll. Public data, never persisted: a stale token misleads.
 */
export function useStoreDisplay(storeRef: string) {
  const { polling } = useConfig();
  const fetcher = useCallback(() => fetchStoreDisplay(storeRef), [storeRef]);
  const { data, isLoading, error, reload } = useResource(fetcher, {
    key: `display:${storeRef}`,
    pollInterval: () => polling.staffBoardMs,
    enabled: storeRef !== '',
  });
  return { display: data, isLoading, error, retry: reload };
}
