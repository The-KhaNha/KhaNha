import { useState } from 'react';
import { errorText } from '../../lib/errorText';
import { useResource } from '../../lib/useResource';
import type { ManagedReviewsPage } from '../../types/api';

/**
 * A moderation list: page one through useResource, further pages on "Load more", appended to it. Never persisted: these
 * reviews are not public.
 */
export function useReviewPages(
  key: string,
  fetchPage: (cursor?: string) => Promise<ManagedReviewsPage>,
) {
  const read = useResource(() => fetchPage(), { key });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  async function loadMore(cursor: string) {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchPage(cursor);
      read.mutate((shown) => ({
        reviews: [...shown.reviews, ...page.reviews],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      setMoreError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  }

  return { ...read, loadMore, loadingMore, moreError };
}
