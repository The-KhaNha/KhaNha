import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as BrandService from '../../src/services/brand.service';
import type * as StoreService from '../../src/services/store.service';
import type * as Cache from '../../src/utils/cache';

// The owner's delete of a branch and the archive of a chain drop every cached read the store (or the chain's template)
// shows in, as an admin's archive does (adminStore-invalidation.safe.test.ts): requireStore reads `store:<id>`, so a
// stale copy would keep an archived store open to its people for the cache's lifetime.
const db = vi.hoisted(() => ({ changed: true, rpcFails: false }));

vi.mock('../../src/utils/supabase', () => {
  const store = {
    id: 'ab',
    slug: 'cafe',
    name: 'North Cafe',
    status: 'DRAFT',
    is_template: false,
    created_at: '2026-12-01T00:00:00Z',
    brand: { id: 'b', name: 'B', slug: 'b' },
    policies: [],
  };
  const from = (table: string) => {
    let columns = '';
    const query = {
      select: (value: string) => ((columns = value), query),
      eq: () => query,
      maybeSingle: () => query,
      single: () => query,
      throwOnError: async () => ({
        // The chain's template, read before its archive; every other read is the branch.
        data: table === 'stores' && columns === 'id, slug' ? { id: 'tp', slug: 'template' } : store,
      }),
    };
    return query;
  };
  const rpc = (name: string) => ({
    throwOnError: async () => {
      // A lost answer: the write may have committed all the same.
      if (db.rpcFails && (name === 'set_store_status' || name === 'archive_brand'))
        throw new Error('connection reset');
      return { data: name === 'store_open_orders' ? 0 : db.changed };
    },
  });
  // An authenticator enrolled long ago, so its fresh code stands as the step-up (domain/stepUp.ts).
  const auth = {
    admin: {
      mfa: {
        listFactors: async () => ({
          data: {
            factors: [
              { factor_type: 'totp', status: 'verified', created_at: '2026-01-01T00:00:00Z' },
            ],
          },
          error: null,
        }),
      },
    },
  };
  return { supabaseAdmin: { from, rpc, auth }, raisedByDatabase: () => undefined };
});

let archiveStore: typeof StoreService.archiveStore;
let archiveChain: typeof BrandService.archiveChain;
let cached: typeof Cache.cached;
let invalidate: typeof Cache.invalidate;
beforeAll(async () => {
  // The setup file has loaded the real client already: reload, so the services get the fake one.
  vi.resetModules();
  ({ archiveStore } = await import('../../src/services/store.service.js'));
  ({ archiveChain } = await import('../../src/services/brand.service.js'));
  ({ cached, invalidate } = await import('../../src/utils/cache.js'));
});

const BRANCH_KEYS = ['store:ab', 'stores:list', 'menu:ab', 'store_eta:ab', 'store_ref:cafe'];
const TEMPLATE_KEYS = ['store:tp', 'stores:list', 'menu:tp', 'store_eta:tp', 'store_ref:template'];
const ctx = {
  actor: { type: 'USER' as const, id: 'u', role: 'CUSTOMER' as const },
  requestId: 'r',
};
// An authenticator code entered just now: the second step is already done, so no code is checked here.
const owner = { id: 'u', totpAt: Math.floor(Date.now() / 1000) };

/** The keys that have to load again: the ones the call evicted. */
async function evicted(keys: string[]): Promise<string[]> {
  const loaded: string[] = [];
  for (const key of keys) await cached(key, 60_000, async () => loaded.push(key));
  return loaded;
}

describe('cache eviction on a delete', () => {
  beforeEach(async () => {
    Object.assign(db, { changed: true, rpcFails: false });
    await evicted([...BRANCH_KEYS, ...TEMPLATE_KEYS]);
  });
  afterEach(() => invalidate());

  it("the owner's branch delete evicts every read of the branch", async () => {
    await archiveStore('ab', { confirmName: ' north cafe ' }, owner, ctx);
    expect(await evicted(BRANCH_KEYS)).toEqual(BRANCH_KEYS);
  });

  it('says whether this request moved the branch, so only the one that did logs the delete', async () => {
    db.changed = true;
    expect((await archiveStore('ab', { confirmName: 'North Cafe' }, owner, ctx)).changed).toBe(
      true,
    );
    // Two at once: the database archives once and answers the other false.
    db.changed = false;
    expect((await archiveStore('ab', { confirmName: 'North Cafe' }, owner, ctx)).changed).toBe(
      false,
    );
    db.changed = true;
  });

  it('a chain archive evicts its template, on a change, a repeat and a lost answer alike', async () => {
    await archiveChain('B', 'Deleted by the owner.', 'u', ctx);
    expect(await evicted(TEMPLATE_KEYS)).toEqual(TEMPLATE_KEYS);

    db.changed = false;
    await expect(archiveChain('b', 'Deleted by the owner.', 'u', ctx)).resolves.toBe(false);
    expect(await evicted(TEMPLATE_KEYS)).toEqual(TEMPLATE_KEYS);

    db.rpcFails = true;
    await expect(archiveChain('b', 'Deleted by the owner.', 'u', ctx)).rejects.toThrow(
      'connection reset',
    );
    expect(await evicted(TEMPLATE_KEYS)).toEqual(TEMPLATE_KEYS);
  });
});
