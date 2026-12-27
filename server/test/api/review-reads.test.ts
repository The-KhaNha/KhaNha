// Local only: reviews, the reads and moderation (P7.5, P7 PR 03). The shown stars appear from rating_min_count published
// ratings on; every review write (submit, a café's report, an admin's decision) shows at once in the cached store,
// store list, menu and review list; a FLAGGED or HIDDEN review is in no public read; the writer is a first name and an
// initial; the owner's order carries what they may still do.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  ManagedReviewDto,
  MenuResponse,
  PublicReviewDto,
  StoreDto,
  StoreSummaryDto,
} from '../../src/types/api';
import { invalidate } from '../../src/utils/cache';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createStoreMember,
  createTestUser,
  deleteTestUser,
  expectError,
  testAuthMatrix,
  testStoreIsolation,
  type TestUser,
} from '../setup/helpers';
import {
  auth,
  customer1,
  customer2,
  menuItem,
  moveStatus,
  placeOrder,
  staff,
  storeId,
  useOrdersFixture,
} from '../setup/orders';
import { useFlag } from '../setup/flags';

useOrdersFixture();
useFlag('reviews', true);

const RATING_SETTINGS = { rating_min_count: 5, rating_prior_mean: 4, rating_prior_weight: 10 };

let manager: TestUser;
let member: TestUser;
let admin: TestUser;
beforeAll(async () => {
  // Fixed here, so the arithmetic below does not depend on what another suite left in site_settings.
  await supabaseAdmin.from('site_settings').update(RATING_SETTINGS).eq('id', true).throwOnError();
  [manager, member, admin] = await Promise.all([
    createStoreMember(storeId, 'MANAGER'),
    createStoreMember(storeId, 'STAFF'),
    createTestUser('ADMIN'),
  ]);
  await supabaseAdmin
    .from('profiles')
    .update({ name: 'Asha Kumari Sharma' })
    .eq('id', customer1.id)
    .throwOnError();
  await supabaseAdmin
    .from('profiles')
    .update({ name: 'Ravi' })
    .eq('id', customer2.id)
    .throwOnError();
  invalidate();
}, 60_000);
afterEach(async () => {
  // This suite's store only: the isolation matrix below makes its reviews once, before its cases run.
  await supabaseAdmin
    .from('store_reviews')
    .delete()
    .eq('store_id', storeId)
    .in('user_id', [customer1.id, customer2.id])
    .throwOnError();
  await supabaseAdmin.from('rating_aggregates').delete().gte('rating_count', 0).throwOnError();
  invalidate();
});
afterAll(() => Promise.all([manager, member, admin].map((user) => deleteTestUser(user))));

/** A collected order of `user` with one line, Cold Coffee. */
async function collected(user = customer1): Promise<{ id: string; lineId: string }> {
  const res = await placeOrder(user, {
    items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const order = res.body.order as { id: string; items: { id: string }[] };
  for (const status of ['PREPARING', 'READY', 'COLLECTED'] as const)
    expect((await moveStatus(order.id, status)).status).toBe(200);
  return { id: order.id, lineId: order.items[0]!.id };
}

/** A collected order of `user`, rated `rating` stars and a thumb on its Cold Coffee; returns the review's id. */
async function reviewed(rating: number, liked = true, user = customer1, comment?: string) {
  const { id, lineId } = await collected(user);
  const res = await api()
    .post(`/api/orders/${id}/review`)
    .set(auth(user.token))
    .send({ rating, comment, items: [{ orderItemId: lineId, liked }] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.review.id as string;
}

const storeRating = async () =>
  ((await api().get(`/api/stores/${storeId}`)).body.store as StoreDto).rating;
const listedRating = async () =>
  ((await api().get('/api/stores')).body.stores as StoreSummaryDto[]).find((s) => s.id === storeId)
    ?.rating;
const menu = async () => (await api().get(`/api/stores/${storeId}/menu`)).body as MenuResponse;
const coffeeLiked = async () =>
  (await menu()).categories.flatMap((c) => c.items).find((i) => i.name === 'Cold Coffee')
    ?.likedPercent;
const publicReviews = async (ref = storeId) => {
  const res = await api().get(`/api/stores/${ref}/reviews`);
  expect(res.status).toBe(200);
  return res.body.reviews as PublicReviewDto[];
};
const report = (reviewId: string, user = manager, reason = 'Names a member of staff') =>
  api()
    .post(`/api/stores/${storeId}/reviews/${reviewId}/report`)
    .set(auth(user.token))
    .send({ reason });
const moderate = (reviewId: string, status: 'PUBLISHED' | 'HIDDEN', user = admin) =>
  api()
    .patch(`/api/admin/reviews/${reviewId}`)
    .set(auth(user.token))
    .send({ status, reason: 'Checked by support' });
const eventsOf = async (reviewId: string) =>
  (
    await supabaseAdmin
      .from('domain_events')
      .select('type, payload')
      .eq('aggregate_type', 'review')
      .eq('aggregate_id', reviewId)
      .order('occurred_at')
      .throwOnError()
  ).data;

/** Every public read that carries the café's score, read once so each sits in the cache before the write under test. */
async function primeCaches() {
  await Promise.all([storeRating(), listedRating(), menu(), publicReviews()]);
}

testAuthMatrix('GET /api/stores/:storeId/reviews/manage', (http) =>
  http.get('/api/stores/00000000-0000-4000-8000-000000000000/reviews/manage'),
);
testAuthMatrix('PATCH /api/admin/reviews/:id', (http) =>
  http
    .patch('/api/admin/reviews/00000000-0000-4000-8000-000000000000')
    .send({ status: 'HIDDEN', reason: 'x' }),
);
testStoreIsolation(
  'GET /api/stores/:storeId/reviews/manage',
  (http, store) => http.get(`/api/stores/${store}/reviews/manage`),
  undefined,
  'MANAGER',
);
testStoreIsolation(
  'POST /api/stores/:storeId/reviews/:reviewId/report',
  (http, store, id) =>
    http.post(`/api/stores/${store}/reviews/${id}/report`).send({ reason: 'Isolation' }),
  async (store) => {
    // A collected order row and its review at the isolation store: enough for the matrix (deleteOrders clears both).
    const { data: order } = await supabaseAdmin
      .from('orders')
      .insert({
        user_id: customer1.id,
        store_id: store,
        store_name: 'Review isolation',
        customer_name: 'Test',
        total_paise: 10_000,
        estimated_ready_at: new Date().toISOString(),
        status: 'COLLECTED',
      })
      .select('id')
      .single()
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('store_reviews')
      .insert({ order_id: order.id, store_id: store, user_id: customer1.id, rating: 4 })
      .select('id')
      .single()
      .throwOnError();
    return data.id;
  },
  'MANAGER',
);

describe('the shown scores', () => {
  it('appear at the fifth published rating in the store, the store list and the menu, at once', async () => {
    for (const [rating, liked] of [
      [5, true],
      [5, true],
      [4, true],
      [4, false],
    ] as const)
      await reviewed(rating, liked);
    await primeCaches();
    expect(await storeRating()).toBeNull();
    expect(await listedRating()).toBeNull();
    expect((await menu()).store.rating).toBeNull();
    expect(await coffeeLiked()).toBeNull();

    // The fifth drops every cached copy: (10 × 4 + 21) / (10 + 5) = 4.07; 4 of 5 thumbs up.
    await reviewed(3, true);
    const shown = { value: 4.1, count: 5 };
    expect(await storeRating()).toEqual(shown);
    expect(await listedRating()).toEqual(shown);
    expect((await menu()).store.rating).toEqual(shown);
    expect(await coffeeLiked()).toBe(80);
    expect(
      (await menu()).categories.flatMap((c) => c.items).find((i) => i.name === 'Veg Sandwich')
        ?.likedPercent,
    ).toBeNull();
  });
});

describe('GET /api/stores/:storeRef/reviews', () => {
  it('lists published reviews newest first, by first name and initial; a flagged one is in no public read', async () => {
    const first = await reviewed(5, true, customer1, 'Lovely coffee');
    const second = await reviewed(4, false, customer2, 'Fine');
    // On the word list: FLAGGED by submit_review, counted nowhere.
    await reviewed(1, false, customer1, 'shit service');

    const { data: store } = await supabaseAdmin
      .from('stores')
      .select('slug')
      .eq('id', storeId)
      .single()
      .throwOnError();
    for (const ref of [storeId, store.slug]) {
      const reviews = await publicReviews(ref);
      expect(reviews.map((r) => r.id)).toEqual([second, first]);
      expect(reviews[1]).toEqual({
        id: first,
        rating: 5,
        comment: 'Lovely coffee',
        tags: [],
        items: [{ menuItemId: menuItem('Cold Coffee').id, name: 'Cold Coffee', liked: true }],
        createdAt: expect.any(String),
        author: 'Asha S.',
      });
      expect(reviews[0]?.author).toBe('Ravi');
      const text = JSON.stringify(reviews);
      for (const secret of ['Sharma', 'Kumari', customer1.id, customer2.id, 'shit'])
        expect(text).not.toContain(secret);
    }
  });

  it('a deleted account is "A customer"', async () => {
    await reviewed(4);
    await supabaseAdmin
      .from('profiles')
      .update({ deleted_at: new Date().toISOString(), name: 'Deleted customer' })
      .eq('id', customer1.id)
      .throwOnError();
    try {
      expect((await publicReviews()).map((r) => r.author)).toEqual(['A customer']);
    } finally {
      await supabaseAdmin
        .from('profiles')
        .update({ deleted_at: null, name: 'Asha Kumari Sharma' })
        .eq('id', customer1.id)
        .throwOnError();
    }
  });

  it('pages 20 at a time with nextCursor', async () => {
    const { id: orderId } = await collected();
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .single()
      .throwOnError();
    // 21 published reviews of copies of one collected order: the paging, not the writing, is under test.
    const { data: copies } = await supabaseAdmin
      .from('orders')
      .insert(
        Array.from({ length: 21 }, () => ({
          user_id: order.user_id,
          store_id: order.store_id,
          store_name: order.store_name,
          customer_name: order.customer_name,
          total_paise: order.total_paise,
          estimated_ready_at: order.estimated_ready_at,
          status: 'COLLECTED' as const,
        })),
      )
      .select('id')
      .throwOnError();
    await supabaseAdmin
      .from('store_reviews')
      .insert(
        copies.map((c) => ({
          order_id: c.id,
          store_id: storeId,
          user_id: customer1.id,
          rating: 4,
        })),
      )
      .throwOnError();
    const page1 = await api().get(`/api/stores/${storeId}/reviews`);
    expect(page1.body.reviews).toHaveLength(20);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await api().get(
      `/api/stores/${storeId}/reviews?cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    );
    expect(page2.body).toEqual({ reviews: [expect.any(Object)], nextCursor: null });
    const ids = [...page1.body.reviews, ...page2.body.reviews].map((r: PublicReviewDto) => r.id);
    expect(new Set(ids).size).toBe(21);
  });

  it('a store that is not trading is 404; a bad cursor is 400', async () => {
    expectError(
      await api().get('/api/stores/00000000-0000-4000-8000-000000000000/reviews'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await api().get(`/api/stores/${storeId}/reviews?cursor=nope`),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe('a café reports a review', () => {
  it('flags it for an admin: out of every public read at once, one event, and a repeat changes nothing', async () => {
    const ids: string[] = [];
    for (const rating of [5, 5, 4, 4, 3]) ids.push(await reviewed(rating));
    const target = ids[0]!;
    await primeCaches();
    expect(await storeRating()).toEqual({ value: 4.1, count: 5 });

    const res = await report(target);
    expect(res.status).toBe(200);
    expect(res.body.review).toMatchObject({
      id: target,
      storeId,
      status: 'FLAGGED',
      reported: { reason: 'Names a member of staff', at: expect.any(String) },
      moderated: null,
      author: 'Asha S.',
    });
    // Four published ratings left: under rating_min_count.
    expect(await storeRating()).toBeNull();
    expect(await listedRating()).toBeNull();
    expect(await coffeeLiked()).toBeNull();
    expect((await publicReviews()).map((r) => r.id)).not.toContain(target);

    const again = await report(target, manager, 'Again');
    expect(again.status).toBe(200);
    expect(again.body.review.reported.reason).toBe('Names a member of staff');
    expect(await eventsOf(target)).toEqual([
      // submit_review's, then the report's: the reason is free text and stays out of the event.
      expect.objectContaining({ type: 'review.submitted' }),
      { type: 'review.reported', payload: { from: 'PUBLISHED', to: 'FLAGGED' } },
    ]);
  });

  it('stays flagged through a clean edit by the customer, after an earlier decision too', async () => {
    const { id: orderId, lineId } = await collected();
    const send = (comment: string) =>
      api()
        .post(`/api/orders/${orderId}/review`)
        .set(auth(customer1.token))
        .send({ rating: 4, comment, items: [{ orderItemId: lineId, liked: true }] });
    const id = (await send('Fine')).body.review.id as string;

    expect((await report(id)).status).toBe(200);
    expect((await send('Lovely coffee')).body.review.status).toBe('FLAGGED');
    expect(await publicReviews()).toEqual([]);

    // Reported again after an admin published it: the old decision does not answer the new report.
    expect((await moderate(id, 'PUBLISHED')).status).toBe(200);
    expect((await report(id)).status).toBe(200);
    expect((await send('Good coffee')).body.review.status).toBe('FLAGGED');
    expect(await publicReviews()).toEqual([]);

    // The word filter's own flag, with the report answered, still clears on a clean edit.
    expect((await moderate(id, 'PUBLISHED')).status).toBe(200);
    expect((await send('shit service')).body.review.status).toBe('FLAGGED');
    expect((await send('Better now')).body.review.status).toBe('PUBLISHED');
  });

  it('the store list shows every status to its managers, and a status narrows it', async () => {
    const published = await reviewed(5);
    const flagged = await reviewed(1, false, customer1, 'shit');
    const all = await api().get(`/api/stores/${storeId}/reviews/manage`).set(auth(manager.token));
    expect(all.status).toBe(200);
    expect((all.body.reviews as ManagedReviewDto[]).map((r) => [r.id, r.status])).toEqual([
      [flagged, 'FLAGGED'],
      [published, 'PUBLISHED'],
    ]);
    const narrowed = await api()
      .get(`/api/stores/${storeId}/reviews/manage?status=FLAGGED`)
      .set(auth(manager.token));
    expect((narrowed.body.reviews as ManagedReviewDto[]).map((r) => r.id)).toEqual([flagged]);
    const oneStar = await api()
      .get(`/api/stores/${storeId}/reviews/manage?rating=1`)
      .set(auth(manager.token));
    expect((oneStar.body.reviews as ManagedReviewDto[]).map((r) => r.id)).toEqual([flagged]);
    expect(all.body.reviews[0].storeName).toEqual(expect.any(String));
    expect(all.body.reviews[0].storeName.length).toBeGreaterThan(0);
    expectError(
      await api().get(`/api/stores/${storeId}/reviews/manage?rating=6`).set(auth(manager.token)),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('is refused to staff (403) and an unknown or malformed review is 404', async () => {
    const id = await reviewed(4);
    expectError(await report(id, member), 403, 'FORBIDDEN');
    expectError(
      await api().get(`/api/stores/${storeId}/reviews/manage`).set(auth(staff.token)),
      403,
      'FORBIDDEN',
    );
    expectError(await report('00000000-0000-4000-8000-000000000000'), 404, 'NOT_FOUND');
    expectError(await report('not-a-uuid'), 404, 'NOT_FOUND');
  });

  it('needs a reason of 1 to 200 characters', async () => {
    const id = await reviewed(4);
    expectError(await report(id, manager, '   '), 400, 'VALIDATION_ERROR');
    expectError(await report(id, manager, 'x'.repeat(201)), 400, 'VALIDATION_ERROR');
  });
});

describe('an admin moderates', () => {
  it('publishes a flagged review back into the counts and hides it again, each audited, at once', async () => {
    const ids: string[] = [];
    for (const rating of [5, 5, 4, 4, 3]) ids.push(await reviewed(rating));
    const target = ids[0]!;
    expect((await report(target)).status).toBe(200);

    const queue = await api().get('/api/admin/reviews').set(auth(admin.token));
    expect(queue.status).toBe(200);
    expect((queue.body.reviews as ManagedReviewDto[]).map((r) => r.id)).toContain(target);

    await primeCaches();
    const published = await moderate(target, 'PUBLISHED');
    expect(published.status).toBe(200);
    expect(published.body.review).toMatchObject({
      status: 'PUBLISHED',
      moderated: { reason: 'Checked by support', at: expect.any(String) },
    });
    expect(await storeRating()).toEqual({ value: 4.1, count: 5 });
    expect((await publicReviews()).map((r) => r.id)).toContain(target);

    const hidden = await moderate(target, 'HIDDEN');
    expect(hidden.body.review.status).toBe('HIDDEN');
    expect(await storeRating()).toBeNull();
    expect(await listedRating()).toBeNull();
    expect((await publicReviews()).map((r) => r.id)).not.toContain(target);
    const hiddenQueue = await api().get('/api/admin/reviews?status=HIDDEN').set(auth(admin.token));
    expect((hiddenQueue.body.reviews as ManagedReviewDto[]).map((r) => r.id)).toEqual([target]);

    // A repeat writes nothing.
    expect((await moderate(target, 'HIDDEN')).status).toBe(200);
    expect((await eventsOf(target)).map((e) => e.type)).toEqual([
      'review.submitted',
      'review.reported',
      'review.moderated',
      'review.moderated',
    ]);
    const { data: audit } = await supabaseAdmin
      .from('audit_log')
      .select('action, actor_id, changes')
      .eq('entity_type', 'review')
      .eq('entity_id', target)
      .eq('actor_id', admin.id)
      .order('occurred_at')
      .throwOnError();
    expect(audit).toEqual([
      {
        action: 'review.changed',
        actor_id: admin.id,
        changes: { status: ['FLAGGED', 'PUBLISHED'] },
      },
      {
        action: 'review.changed',
        actor_id: admin.id,
        changes: { status: ['PUBLISHED', 'HIDDEN'] },
      },
    ]);
  });

  it('is for admins only, and an unknown review is 404', async () => {
    const id = await reviewed(4);
    expectError(await moderate(id, 'HIDDEN', manager), 403, 'FORBIDDEN');
    expectError(await moderate('00000000-0000-4000-8000-000000000000', 'HIDDEN'), 404, 'NOT_FOUND');
    expectError(
      await api()
        .patch(`/api/admin/reviews/${id}`)
        .set(auth(admin.token))
        .send({ status: 'FLAGGED', reason: 'x' }),
      400,
      'VALIDATION_ERROR',
    );
  });
});

describe("the owner's order", () => {
  it('says until when they may rate it, then their review; staff never see it', async () => {
    const { id, lineId } = await collected();
    const mine = await api().get(`/api/orders/${id}`).set(auth(customer1.token));
    expect(mine.body.order.review).toEqual({ id: null, until: expect.any(String) });
    const listed = await api().get('/api/orders').set(auth(customer1.token));
    expect(listed.body.orders.find((o: { id: string }) => o.id === id).review).toEqual({
      id: null,
      until: expect.any(String),
    });

    const res = await api()
      .post(`/api/orders/${id}/review`)
      .set(auth(customer1.token))
      .send({ rating: 4, items: [{ orderItemId: lineId, liked: true }] });
    expect(
      (await api().get(`/api/orders/${id}`).set(auth(customer1.token))).body.order.review,
    ).toEqual({
      id: res.body.review.id,
      rating: 4,
      comment: null,
      tags: [],
      items: [{ orderItemId: lineId, liked: true }],
      editableUntil: res.body.review.editableUntil,
    });

    const board = await api().get(`/api/stores/${storeId}/orders/${id}`).set(auth(staff.token));
    expect(board.status).toBe(200);
    expect(board.body.order).not.toHaveProperty('review');
    const boardList = await api().get(`/api/stores/${storeId}/orders`).set(auth(staff.token));
    expect(boardList.body.orders.find((o: { id: string }) => o.id === id)).not.toHaveProperty(
      'review',
    );
  });

  it('is null for an order not collected, and while reviews are off', async () => {
    const placed = await placeOrder(customer1, {
      items: [{ menuItemId: menuItem('Cold Coffee').id, quantity: 1 }],
    });
    expect(
      (await api().get(`/api/orders/${placed.body.order.id}`).set(auth(customer1.token))).body.order
        .review,
    ).toBeNull();
    const { id } = await collected();
    await supabaseAdmin
      .from('feature_flags')
      .update({ enabled: false })
      .eq('key', 'reviews')
      .throwOnError();
    invalidate();
    try {
      expect(
        (await api().get(`/api/orders/${id}`).set(auth(customer1.token))).body.order.review,
      ).toBeNull();
    } finally {
      await supabaseAdmin
        .from('feature_flags')
        .update({ enabled: true })
        .eq('key', 'reviews')
        .throwOnError();
      invalidate();
    }
  });
});
