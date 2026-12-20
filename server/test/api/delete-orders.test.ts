// deleteOrders (test/setup/helpers.ts) runs in most suites' teardown through deleteTestStores. Its CLI path
// (localExec, a `supabase db query` process per call) runs only when an order matches: run for every teardown, it
// made the CI server-tests job ~30% slower and past its timeout (#313). Local only.
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { deleteOrders } from '../setup/helpers';

const execFileSync = vi.hoisted(() => vi.fn());
// Hoisted above the imports, so helpers.ts gets the spy.
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync,
}));

describe('deleteOrders', () => {
  it('starts no CLI process when nothing matches, by store, by customer or by id', async () => {
    await deleteOrders('store_id', [randomUUID()]);
    await deleteOrders('user_id', [randomUUID(), randomUUID()]);
    await deleteOrders('id', [randomUUID()]);
    await deleteOrders('store_id', []);
    expect(execFileSync).not.toHaveBeenCalled();
  });
});
