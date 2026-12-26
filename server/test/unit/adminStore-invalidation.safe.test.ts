import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AdminStoreService from '../../src/services/adminStore.service';
import type * as Cache from '../../src/utils/cache';

const db = vi.hoisted(() => ({ changed: true, readFails: false, rpcFails: false }));

vi.mock('../../src/utils/supabase', () => {
  const from = () => {
    let columns = '';
    const query = {
      select: (value: string) => ((columns = value), query),
      eq: () => query,
      maybeSingle: () => query,
      single: () => query,
      throwOnError: async () => {
        if (columns !== 'slug' && db.readFails) throw new Error('read failed');
        return {
          data: { id: 'ab', slug: 'cafe', name: 'Cafe', brand: { id: 'b', name: 'B' } },
        };
      },
    };
    return query;
  };
  const rpc = (name: string) => ({
    throwOnError: async () => {
      // A lost answer: the write may have committed all the same.
      if (name === 'set_store_status' && db.rpcFails) throw new Error('connection reset');
      return { data: name === 'set_store_status' ? db.changed : [] };
    },
  });
  return { supabaseAdmin: { from, rpc }, raisedByDatabase: () => false };
});

let changeStoreStatus: typeof AdminStoreService.changeStoreStatus;
let cached: typeof Cache.cached;
let invalidate: typeof Cache.invalidate;
beforeAll(async () => {
  // The setup file has loaded the real client already: reload, so the service gets the fake one.
  vi.resetModules();
  ({ changeStoreStatus } = await import('../../src/services/adminStore.service.js'));
  ({ cached, invalidate } = await import('../../src/utils/cache.js'));
});

const KEYS = ['store:ab', 'stores:list', 'menu:ab', 'store_eta:ab', 'store_ref:cafe'];
const ctx = { actor: { type: 'USER' as const, id: 'u', role: 'ADMIN' as const }, requestId: 'r' };
const suspend = (id: string) => changeStoreStatus(id, 'SUSPENDED', 'reason', ctx);

/** The keys that have to load again: the ones the call evicted. */
async function evicted(): Promise<string[]> {
  const loaded: string[] = [];
  for (const key of KEYS) await cached(key, 60_000, async () => loaded.push(key));
  return loaded;
}

describe('changeStoreStatus cache eviction', () => {
  beforeEach(async () => {
    Object.assign(db, { changed: true, readFails: false, rpcFails: false });
    await evicted();
  });
  afterEach(() => invalidate());

  it('evicts the lower-case keys for an upper-case id', async () => {
    await suspend('AB');
    expect(await evicted()).toEqual(KEYS);
  });

  it('evicts even when the response read fails', async () => {
    db.readFails = true;
    await expect(suspend('ab')).rejects.toThrow('read failed');
    expect(await evicted()).toEqual(KEYS);
  });

  it('evicts when the status write fails unexpectedly', async () => {
    db.rpcFails = true;
    await expect(suspend('ab')).rejects.toThrow('connection reset');
    expect(await evicted()).toEqual(KEYS);
  });

  it('evicts on a repeat', async () => {
    db.changed = false;
    await expect(suspend('ab')).resolves.toMatchObject({ changed: false });
    expect(await evicted()).toEqual(KEYS);
  });
});
