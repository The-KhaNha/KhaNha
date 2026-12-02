// Local only: a menu request that resolved its store before a settings save must not fill `store_eta:<id>` with the
// old wait (CodeRabbit, PR 231).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { invalidateStoreEta, storeEta } from '../../src/services/eta.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { deleteTestStores } from '../setup/helpers';

const tag = randomUUID().slice(0, 8);
let brandId = '';
let storeId = '';

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'ETA stale', slug: `eta-stale-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  const { data: store } = await supabaseAdmin
    .from('stores')
    .insert({
      name: 'ETA stale',
      slug: `eta-stale-${tag}`,
      brand_id: brandId,
      status: 'ACTIVE',
      is_open: true,
      tagline: 'Test',
      description: 'A store for eta-stale-snapshot.test.ts',
    })
    .select('id')
    .single()
    .throwOnError();
  storeId = store.id;
}, 60_000);

afterAll(async () => {
  await deleteTestStores([storeId], [brandId], []);
});

it('does not cache a wait built from a store row read before the settings save', async () => {
  const { data: before } = await supabaseAdmin
    .from('stores')
    .select(
      'id, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders, eta_queue_minutes, eta_buffer_minutes, eta_max_minutes',
    )
    .eq('id', storeId)
    .single()
    .throwOnError();
  // The save lands (and drops the key) after the request resolved `before`.
  await supabaseAdmin
    .from('stores')
    .update({ eta_base_minutes: 40, eta_max_minutes: 120 })
    .eq('id', storeId)
    .throwOnError();
  invalidateStoreEta(storeId);

  const stale = await storeEta(before);
  const { low } = await storeEta(before);
  expect(low).toBe(stale.low);
  // The old base (default) would give a shorter wait than the saved 40.
  expect(stale.low).toBeGreaterThanOrEqual(40);
});
