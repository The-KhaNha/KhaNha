import { useRef, useState } from 'react';
import { useResource } from '../../lib/useResource';
import { fetchAdminStores } from '../../services/admin';
import type { AdminStore, StoreStatus } from '../../types/api';

/** The admin's Stores list under one status filter, page by page. Not persisted: admin-only data. */
export function useAdminStores() {
  const [status, setStatus] = useState<StoreStatus | ''>('');
  // Bumped to start a filtered list again from its first page, with a fresh cursor.
  const [revision, setRevision] = useState(0);
  const key = `admin:stores:${status}:${revision}`;
  const { data, isLoading, error, reload, mutate } = useResource(
    () => fetchAdminStores(status || undefined),
    { key },
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  // A page belongs to the list it was asked for. A counter, not the key: A, B, then A again is a new list.
  const generation = useRef(0);
  // The filter now, for a status change that resolves after the admin picked another one.
  const currentStatus = useRef(status);

  function newList() {
    generation.current += 1;
    setLoadingMore(false);
    setMoreError(null);
  }

  function filterBy(next: StoreStatus | '') {
    if (next === status) return;
    newList();
    currentStatus.current = next;
    setStatus(next);
  }

  async function loadMore(cursor: number) {
    const asked = generation.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchAdminStores(status || undefined, cursor);
      if (asked !== generation.current) return;
      mutate((shown) => ({
        stores: [...shown.stores, ...page.stores],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      if (asked === generation.current) setMoreError(err);
    } finally {
      if (asked === generation.current) setLoadingMore(false);
    }
  }

  /** After a status change: under a filter the store may no longer match and every later offset has moved. */
  function applySaved(saved: AdminStore) {
    if (currentStatus.current) {
      newList();
      setRevision((n) => n + 1);
    } else
      mutate((page) => ({
        ...page,
        stores: page.stores.map((s) => (s.id === saved.id ? saved : s)),
      }));
  }

  return {
    status,
    filterBy,
    data,
    isLoading,
    error,
    reload,
    loadMore,
    loadingMore,
    moreError,
    applySaved,
  };
}
