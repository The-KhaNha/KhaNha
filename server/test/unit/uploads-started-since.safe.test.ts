import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as MediaService from '../../src/services/media.service';

// Security scan 27 December 2026, F7: the complaint photo bound counts every upload started. Leaving out the FAILED
// ones let a customer send bytes that fail the decode and start again without end, keeping the single worker busy.
const filters = vi.hoisted(() => [] as { method: string; column: unknown }[]);
vi.mock('../../src/utils/supabase', () => {
  const chain: object = new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop === 'throwOnError'
          ? async () => ({ count: 2 })
          : (column: unknown) => {
              filters.push({ method: prop, column });
              return chain;
            },
    },
  );
  return { supabaseAdmin: chain, raisedByDatabase: () => null };
});

let uploadsStartedSince: typeof MediaService.uploadsStartedSince;
beforeAll(async () => {
  vi.resetModules();
  ({ uploadsStartedSince } = await import('../../src/services/media.service.js'));
});

describe('uploadsStartedSince', () => {
  it('counts a complaint’s uploads whatever their status', async () => {
    await expect(
      uploadsStartedSince({ customerId: 'u1', complaintId: 'c1' }, new Date(0)),
    ).resolves.toBe(2);
    expect(filters.some((f) => f.column === 'status')).toBe(false);
    expect(filters).toContainEqual({ method: 'gte', column: 'created_at' });
  });
});
