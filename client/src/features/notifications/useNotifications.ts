import { useEffect, useState } from 'react';
import { useResource } from '../../lib/useResource';
import { ApiError } from '../../services/api';
import { fetchNotifications, markNotificationsRead } from '../../services/notifications';
import type { Notification as AppNotification } from '../../types/api';

/**
 * The caller's inbox: the first page through useResource (never persisted: it is one person's), further pages on
 * "Load more", and one "read" once the first page is in, so its rows keep their unread look for this visit.
 */
export function useNotifications() {
  const first = useResource(() => fetchNotifications(), { key: 'notifications' });
  const [more, setMore] = useState<AppNotification[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<ApiError | null>(null);

  const loaded = first.data !== null;
  useEffect(() => {
    if (loaded) markNotificationsRead().catch(() => {});
  }, [loaded]);

  const nextCursor = cursor === undefined ? (first.data?.nextCursor ?? null) : cursor;

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await fetchNotifications(nextCursor);
      setMore((rows) => [...rows, ...page.notifications]);
      setCursor(page.nextCursor);
      // Cleared only once it worked: the retry button keeps its place (and a keyboard user's focus) meanwhile.
      setMoreError(null);
    } catch (err) {
      setMoreError(
        err instanceof ApiError ? err : new ApiError(0, 'INTERNAL', 'Something went wrong.'),
      );
    } finally {
      setLoadingMore(false);
    }
  }

  return {
    ...first,
    rows: [...(first.data?.notifications ?? []), ...more],
    nextCursor,
    loadMore,
    loadingMore,
    moreError,
  };
}
