import { useLayoutEffect, useRef, useState } from 'react';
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
  // Which list a further page belongs to: a new key or a reload starts another, and an older page is dropped.
  const generation = useRef(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // Until a reload's first page is in, the cursor on screen is the old list's.
  const [reloading, setReloading] = useState(false);

  function reset() {
    setLoadingMore(false);
    setMoreError(null);
  }
  // State resets while rendering the new key; the ref moves in a layout effect, before useResource's effect fetches it.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    reset();
    setReloading(false);
  }
  useLayoutEffect(() => {
    generation.current += 1;
  }, [key]);

  const read = useResource(
    async () => {
      const started = generation.current;
      try {
        return await fetchPage();
      } finally {
        if (started === generation.current) setReloading(false);
      }
    },
    { key },
  );

  function reload() {
    generation.current += 1;
    reset();
    setReloading(true);
    read.reload();
  }

  async function loadMore(cursor: string) {
    const started = generation.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchPage(cursor);
      if (started !== generation.current) return;
      read.mutate((shown) => ({
        reviews: [...shown.reviews, ...page.reviews],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      if (started === generation.current) setMoreError(errorText(err));
    } finally {
      if (started === generation.current) setLoadingMore(false);
    }
  }

  return { ...read, reload, loadMore, loadingMore: loadingMore || reloading, moreError };
}
