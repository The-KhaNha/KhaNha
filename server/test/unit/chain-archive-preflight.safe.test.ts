// A chain with a branch still open is refused before the second step (#394 review): an emailed code is spent by
// checking it, so the refusal must come first. archive_brand counts again under its lock for a branch opened after.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as BrandService from '../../src/services/brand.service';

const BRAND = '00000000-0000-4000-8000-0000000000b1';
const confirmSecondStep = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../src/services/auth.service', () => ({ confirmSecondStep }));
vi.mock('../../src/utils/supabase', () => {
  const from = (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      neq: () => query,
      single: () => query,
      throwOnError: async () =>
        table === 'brands'
          ? { data: { name: 'North Chain', status: 'ACTIVE' } }
          : { data: null, count: 1 },
    };
    return query;
  };
  return { supabaseAdmin: { from, rpc: vi.fn() }, raisedByDatabase: () => false };
});

let archiveBrand: typeof BrandService.archiveBrand;

beforeAll(async () => {
  // The setup file has loaded the real modules: reload, so the service gets the fakes.
  vi.resetModules();
  ({ archiveBrand } = await import('../../src/services/brand.service.js'));
});

describe('archiveBrand', () => {
  it('refuses an open branch with 409 before the second step checks (and spends) a code', async () => {
    await expect(
      archiveBrand(
        BRAND,
        { confirmName: 'north chain', code: '123456' },
        { id: 'u', ownedBrandIds: [BRAND] },
        { actor: { type: 'USER', id: 'u', role: 'CUSTOMER' }, requestId: 'r' },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS_TRANSITION' });
    expect(confirmSecondStep).not.toHaveBeenCalled();
  });
});
