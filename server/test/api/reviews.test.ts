// Local only: reviews (P7.5, P7 PR 02). A customer rates their own collected order inside review_window_days, once,
// and may change it for 24 hours; rating_aggregates always equals a recount of the PUBLISHED ratings; a comment on the
// word list is FLAGGED and counts nowhere; each change leaves one event and a repeat none.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import { expectError, testAuthMatrix } from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  moveStatus,
  orderBody,
  placeOrder,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { activePolicyVersion } from '../setup/payments';

useOrdersFixture();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

async function setFlag(enabled: boolean) {
  await supabaseAdmin.from('feature_flags').update({ enabled }).eq('key', 'reviews').throwOnError();
  invalidate();
}
beforeAll(() => setFlag(true));
afterEach(async () => {
  await supabaseAdmin
    .from('store_reviews')
    .delete()
    .in('user_id', [customer1.id, customer2.id])
    .throwOnError();
  // The totals of the reviews just deleted: each test compares them with a recount of its own.
  await supabaseAdmin.from('rating_aggregates').delete().gte('rating_count', 0).throwOnError();
  await setFlag(true);
});
afterAll(() => setFlag(false));

interface Line {
  id: string;
  menuItemId: string;
}
/** A collected order of `user` with two lines: Cold Coffee and Veg Sandwich (neither has a stock count to run out). */
async function collected(user = customer1): Promise<{ id: string; lines: Line[] }> {
  const res = await placeOrder(user, {
    items: [
      { menuItemId: menuItem('Cold Coffee').id, quantity: 1 },
      { menuItemId: menuItem('Veg Sandwich').id, quantity: 1 },
    ],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const order = res.body.order as { id: string; items: Line[] };
  for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
    expect((await moveStatus(order.id, status)).status).toBe(200);
  return { id: order.id, lines: order.items };
}

const review = (orderId: string, body: object, user = customer1) =>
  api().post(`/api/orders/${orderId}/review`).set(auth(user.token)).send(body);

/** The table's totals for the store and its items, against a recount of the PUBLISHED rows. */
async function expectAggregatesMatchRecount() {
  const { data: reviews } = await supabaseAdmin
    .from('store_reviews')
    .select('rating')
    .eq('store_id', storeId)
    .eq('status', 'PUBLISHED')
    .throwOnError();
  const { data: thumbs } = await supabaseAdmin
    .from('item_ratings')
    .select('menu_item_id, rating, review:store_reviews!inner (status)')
    .eq('store_id', storeId)
    .eq('review.status', 'PUBLISHED')
    .throwOnError();
  const { data: aggregates } = await supabaseAdmin
    .from('rating_aggregates')
    .select('entity_type, entity_id, rating_count, rating_sum')
    .throwOnError();
  const store = aggregates.find((a) => a.entity_type === 'store' && a.entity_id === storeId);
  expect(store ?? { rating_count: 0, rating_sum: 0 }).toMatchObject({
    rating_count: reviews.length,
    rating_sum: reviews.reduce((sum, r) => sum + r.rating, 0),
  });
  // Every rated dish has its row, and no dish's row is stale.
  const dishes = aggregates.filter((a) => a.entity_type === 'menu_item');
  for (const id of new Set([
    ...thumbs.map((t) => t.menu_item_id),
    ...dishes.map((a) => a.entity_id),
  ])) {
    const mine = thumbs.filter((t) => t.menu_item_id === id);
    expect(dishes.find((a) => a.entity_id === id)).toMatchObject({
      rating_count: mine.length,
      rating_sum: mine.reduce((sum, t) => sum + t.rating, 0),
    });
  }
}

const eventsOf = async (reviewId: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('type, actor, request_id')
      .eq('aggregate_type', 'review')
      .eq('aggregate_id', reviewId)
      // id is a random uuid: only the time orders them.
      .order('occurred_at')
      .throwOnError()
  ).data;

testAuthMatrix('POST /api/orders/:id/review', (http) =>
  http.post('/api/orders/00000000-0000-4000-8000-000000000000/review').send({ rating: 5 }),
);

describe('POST /api/orders/:id/review', () => {
  it('rates a collected order: stars, thumbs and tags, one event and one audit row by the caller', async () => {
    const { id, lines } = await collected();
    const res = await review(id, {
      rating: 4,
      comment: 'Lovely coffee',
      tags: ['great_taste', 'quick'],
      items: [
        { orderItemId: lines[0]!.id, liked: true },
        { orderItemId: lines[1]!.id, liked: false },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.review).toMatchObject({
      orderId: id,
      rating: 4,
      comment: 'Lovely coffee',
      tags: ['great_taste', 'quick'],
      status: 'PUBLISHED',
    });
    expect(res.body.review.items).toEqual(
      expect.arrayContaining([
        { orderItemId: lines[0]!.id, liked: true },
        { orderItemId: lines[1]!.id, liked: false },
      ]),
    );
    // Just collected: the edit hours close long before the collection window does.
    expect(Date.parse(res.body.review.editableUntil) - Date.parse(res.body.review.createdAt)).toBe(
      DAY,
    );
    const events = await eventsOf(res.body.review.id);
    expect(events).toEqual([
      {
        type: 'review.submitted',
        actor: expect.objectContaining({ id: customer1.id }),
        request_id: res.headers['x-request-id'],
      },
    ]);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('actor_id, request_id, changes')
      .eq('entity_type', 'review')
      .eq('entity_id', res.body.review.id)
      .throwOnError();
    // The status only: never the customer's words.
    expect(audit).toEqual([
      {
        actor_id: customer1.id,
        request_id: res.headers['x-request-id'],
        changes: { status: [null, 'PUBLISHED'] },
      },
    ]);
    await expectAggregatesMatchRecount();
  });

  it('editableUntil is the end of the collection window when that closes first', async () => {
    const { id } = await collected();
    const collectedAt = at(-7 * DAY + HOUR);
    await supabaseAdmin
      .from('orders')
      .update({ pickup_verified_at: collectedAt })
      .eq('id', id)
      .throwOnError();
    const res = await review(id, { rating: 5 });
    expect(res.status).toBe(201);
    expect(Date.parse(res.body.review.editableUntil)).toBe(Date.parse(collectedAt) + 7 * DAY);
  });

  it('a repeat changes nothing and emits nothing; an edit inside 24 hours is 200 and recounts', async () => {
    const { id, lines } = await collected();
    const body = { rating: 5, items: [{ orderItemId: lines[0]!.id, liked: true }] };
    const first = await review(id, body);
    expect(first.status).toBe(201);
    const repeat = await review(id, body);
    expect(repeat.status).toBe(200);
    expect(await eventsOf(first.body.review.id)).toHaveLength(1);

    const edit = await review(id, {
      rating: 2,
      items: [{ orderItemId: lines[1]!.id, liked: false }],
    });
    expect(edit.status).toBe(200);
    expect(edit.body.review).toMatchObject({ id: first.body.review.id, rating: 2 });
    expect(edit.body.review.items).toEqual([{ orderItemId: lines[1]!.id, liked: false }]);
    expect((await eventsOf(first.body.review.id)).map((e) => e.type)).toEqual([
      'review.submitted',
      'review.edited',
    ]);
    // The thumb taken off Cold Coffee is recounted away too.
    await expectAggregatesMatchRecount();
    const { data: coffee } = await supabaseAdmin
      .from('rating_aggregates')
      .select('rating_count')
      .eq('entity_type', 'menu_item')
      .eq('entity_id', menuItem('Cold Coffee').id)
      .single()
      .throwOnError();
    expect(coffee.rating_count).toBe(0);
  });

  it('two submits sent together leave one review and totals that match a recount', async () => {
    const { id } = await collected();
    const results = await Promise.all([review(id, { rating: 5 }), review(id, { rating: 3 })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const { data: rows } = await supabaseAdmin
      .from('store_reviews')
      .select('id')
      .eq('order_id', id)
      .throwOnError();
    expect(rows).toHaveLength(1);
    await expectAggregatesMatchRecount();
  });

  it('a comment on the word list is FLAGGED and counts nowhere', async () => {
    const { id } = await collected();
    const res = await review(id, { rating: 1, comment: 'This was SHIT, honestly' });
    expect(res.status).toBe(201);
    expect(res.body.review.status).toBe('FLAGGED');
    await expectAggregatesMatchRecount();
  });

  describe('who may rate', () => {
    it("someone else's order is 404, as a missing one", async () => {
      const { id } = await collected(customer2);
      expectError(await review(id, { rating: 5 }), 404, 'NOT_FOUND');
      expectError(
        await review('00000000-0000-4000-8000-000000000000', { rating: 5 }),
        404,
        'NOT_FOUND',
      );
    });

    it('an order not yet collected is 409 REVIEW_NOT_ALLOWED', async () => {
      const id = (await placeOrder(customer1)).body.order.id as string;
      expectError(await review(id, { rating: 5 }), 409, 'REVIEW_NOT_ALLOWED');
    });

    it('an order never paid for is 409 REVIEW_NOT_ALLOWED to its owner', async () => {
      const started = await api()
        .post('/api/checkout')
        .set(auth(customer1.token))
        .send({
          ...orderBody(),
          idempotencyKey: randomUUID(),
          policyVersion: await activePolicyVersion(storeId),
          customerPhone: '9876543210',
        });
      expect(started.status, JSON.stringify(started.body)).toBe(201);
      expect(started.body.order.status).toBe('PENDING_PAYMENT');
      expectError(await review(started.body.order.id, { rating: 5 }), 409, 'REVIEW_NOT_ALLOWED');
    });

    it('outside review_window_days is 409 REVIEW_NOT_ALLOWED', async () => {
      const { id } = await collected();
      await supabaseAdmin
        .from('orders')
        .update({ pickup_verified_at: at(-8 * DAY) })
        .eq('id', id)
        .throwOnError();
      expectError(await review(id, { rating: 5 }), 409, 'REVIEW_NOT_ALLOWED');
    });

    it('a change after the 24 hours is 409 REVIEW_EXISTS, and the review stays as it was', async () => {
      const { id } = await collected();
      const first = await review(id, { rating: 5 });
      await supabaseAdmin
        .from('store_reviews')
        .update({ created_at: at(-25 * HOUR) })
        .eq('id', first.body.review.id)
        .throwOnError();
      expectError(await review(id, { rating: 1 }), 409, 'REVIEW_EXISTS');
      const { data } = await supabaseAdmin
        .from('store_reviews')
        .select('rating')
        .eq('id', first.body.review.id)
        .single()
        .throwOnError();
      expect(data.rating).toBe(5);
    });

    it('with the reviews flag off, nobody may rate', async () => {
      const { id } = await collected();
      await setFlag(false);
      expectError(await review(id, { rating: 5 }), 409, 'REVIEW_NOT_ALLOWED');
    });
  });

  describe('validation', () => {
    it.each([
      [{ rating: 0 }, 'rating'],
      [{ rating: 6 }, 'rating'],
      [{ rating: 4.5 }, 'rating'],
      [{ rating: 5, comment: 'x'.repeat(501) }, 'comment'],
      [{ rating: 5, tags: ['tasty'] }, 'tags'],
      [{ rating: 5, tags: ['quick', 'quick'] }, 'tags'],
      [{ rating: 5, extra: true }, undefined],
    ])('%j is 400', async (body, field) => {
      const { id } = await collected();
      const res = await review(id, body);
      expectError(res, 400, 'VALIDATION_ERROR');
      if (field) expect(res.body.error.details).toEqual({ field });
    });

    it('a dish twice, or a line of another order, is 400 on items, and nothing is written', async () => {
      const { id, lines } = await collected();
      const other = await collected(customer2);
      const twice = await review(id, {
        rating: 5,
        items: [
          { orderItemId: lines[0]!.id, liked: true },
          { orderItemId: lines[0]!.id, liked: false },
        ],
      });
      expectError(twice, 400, 'VALIDATION_ERROR');
      const foreign = await review(id, {
        rating: 5,
        items: [{ orderItemId: other.lines[0]!.id, liked: true }],
      });
      expectError(foreign, 400, 'VALIDATION_ERROR');
      expect(foreign.body.error.details).toEqual({ field: 'items' });
      const { data } = await supabaseAdmin
        .from('store_reviews')
        .select('id')
        .eq('order_id', id)
        .throwOnError();
      expect(data).toEqual([]);
    });
  });
});
