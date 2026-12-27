import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ManagedReviewsPage } from '../../types/api';
import { managedReview } from './fixtures';
import { useReviewPages } from './useReviewPages';

const page = (id: string, nextCursor: string | null): ManagedReviewsPage => ({
  reviews: [managedReview({ id })],
  nextCursor,
});

/** A read the test settles by hand. */
function deferred() {
  let resolve!: (value: ManagedReviewsPage) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<ManagedReviewsPage>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Result = { current: ReturnType<typeof useReviewPages> };
const ids = (result: Result) => result.current.data?.reviews.map((r) => r.id);

describe('useReviewPages', () => {
  it.each(['answers', 'fails'])(
    'ignores a further page of the previous filter that %s late',
    async (outcome) => {
      const late = deferred();
      const { result, rerender } = renderHook(
        ({ key }) =>
          useReviewPages(key, (cursor) =>
            cursor ? late.promise : Promise.resolve(page(key, `${key}-2`)),
          ),
        { initialProps: { key: 'all' } },
      );
      await waitFor(() => expect(ids(result)).toEqual(['all']));
      act(() => void result.current.loadMore('all-2'));
      rerender({ key: 'five' });
      await waitFor(() => expect(ids(result)).toEqual(['five']));
      expect(result.current.loadingMore).toBe(false);
      await act(async () => {
        if (outcome === 'answers') late.resolve(page('old', 'old-3'));
        else late.reject(new Error('cut'));
      });
      expect(ids(result)).toEqual(['five']);
      expect(result.current.data?.nextCursor).toBe('five-2');
      expect(result.current.moreError).toBeNull();
    },
  );

  it('ignores a further page asked for before a reload, and holds "Load more" until it is in', async () => {
    const late = deferred();
    const fresh = deferred();
    let firstReads = 0;
    const { result } = renderHook(() =>
      useReviewPages('queue', (cursor) => {
        if (cursor) return late.promise;
        firstReads += 1;
        return firstReads === 1 ? Promise.resolve(page('first', 'c2')) : fresh.promise;
      }),
    );
    await waitFor(() => expect(ids(result)).toEqual(['first']));
    act(() => void result.current.loadMore('c2'));
    act(() => result.current.reload());
    expect(result.current.loadingMore).toBe(true);
    await act(async () => late.resolve(page('third', 'c4')));
    expect(ids(result)).toEqual(['first']);
    await act(async () => fresh.resolve(page('fresh', 'f2')));
    expect(ids(result)).toEqual(['fresh']);
    expect(result.current.data?.nextCursor).toBe('f2');
    expect(result.current.loadingMore).toBe(false);
  });
});
