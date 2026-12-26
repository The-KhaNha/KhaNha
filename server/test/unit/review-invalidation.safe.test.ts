// A committed review write drops the rating caches even when the read for the response fails: a retry reports no
// change, so nothing else would drop them. The database is faked: every table read of a whole row fails.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as ReviewService from '../../src/services/review.service';

const invalidateStore = vi.hoisted(() => vi.fn<(storeId: string) => void>());

vi.mock('../../src/services/store.service', () => ({ invalidateStore }));
vi.mock('../../src/services/flags.service', () => ({ isEnabled: async () => true }));
vi.mock('../../src/services/order.service', () => ({
  getOrder: async () => ({ user_id: 'user-1', store_id: 'store-1' }),
}));
vi.mock('../../src/utils/supabase', async (importOriginal) => {
  const chain: Record<string, unknown> = {};
  for (const step of ['select', 'eq']) chain[step] = () => chain;
  // moderate_review's store lookup answers; the response read after the write does not.
  chain.maybeSingle = () => ({ throwOnError: async () => ({ data: { store_id: 'store-1' } }) });
  chain.single = () => ({ throwOnError: async () => Promise.reject(new Error('read failed')) });
  const rpc = (name: string) => {
    const data = name === 'submit_review' ? { review_id: 'r1', outcome: 'submitted' } : true;
    const result = { throwOnError: async () => ({ data }) };
    return { ...result, single: () => result };
  };
  return {
    ...(await importOriginal<typeof import('../../src/utils/supabase')>()),
    supabaseAdmin: { from: () => chain, rpc },
  };
});

let moderateReview: typeof ReviewService.moderateReview;
let submitReview: typeof ReviewService.submitReview;
beforeAll(async () => {
  vi.resetModules();
  ({ moderateReview, submitReview } = await import('../../src/services/review.service.js'));
});

const ID = '00000000-0000-4000-8000-000000000001';
const ctx = {
  actor: { type: 'USER' as const, id: ID, role: 'ADMIN' as const },
  requestId: 'req-1',
};
const user = { id: 'user-1', role: 'CUSTOMER' as const } as Parameters<
  typeof ReviewService.submitReview
>[0];

describe('rating caches after a committed review write', () => {
  it.each([
    [
      'submitReview',
      () => submitReview(user, ID, { rating: 5, tags: [], items: [] } as never, ctx),
    ],
    ['moderateReview', () => moderateReview(ID, 'HIDDEN', 'spam', ctx)],
  ])('%s drops them when the response read fails', async (_name, write) => {
    invalidateStore.mockClear();
    await expect(write()).rejects.toThrow('read failed');
    expect(invalidateStore).toHaveBeenCalledWith('store-1');
  });
});
