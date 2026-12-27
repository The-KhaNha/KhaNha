// Local only: notifications (P6.3). Order events become one row per recipient (idempotent by event and user), quiet
// when stale or overtaken; the store's people hear about new orders and other stores' do not; the inbox returns the
// caller's own rows only; a push goes once per live subscription, is checked again before each send, and a device
// that moved to another account or a gone endpoint gets nothing more. Push subscriptions accept browser push services
// only.
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { notifyHandler } from '../../src/jobs/notify';
import type { DomainEvent } from '../../src/jobs/runner';
import { fakePushSender, type FakePushSender } from '../../src/integrations/push/fake';
import { usePushSender } from '../../src/integrations/push';
import type { OrderStatus } from '../../src/types/enums';
import { invalidate } from '../../src/utils/cache';
import { env } from '../../src/utils/env';
import { IntegrationError } from '../../src/utils/errors';
import { supabaseAdmin } from '../../src/utils/supabase';
import { api } from '../setup/api';
import {
  createBrandOwner,
  createStoreMember,
  createTestUser,
  deleteTestStores,
  expectError,
  localExec,
  localSql,
  type TestUser,
  moveOrder,
} from '../setup/helpers';
import { paidOrderRequest } from '../setup/payments';

const tag = randomUUID().slice(0, 8);
const store = { a: '', b: '' };
const item = { a: '', b: '' };
let brandId = '';
let owner: TestUser;
let staffA: TestUser;
let staffB: TestUser;
let customer: TestUser;
let other: TestUser;
const users: TestUser[] = [];
const log = pino({ level: 'silent' });
let fake: FakePushSender;

const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
const place = async (key: 'a' | 'b' = 'a') => {
  const res = await paidOrderRequest()
    .set(auth(customer))
    .send({
      customerPhone: '9876543210',
      storeId: store[key],
      items: [{ menuItemId: item[key], quantity: 1 }],
    });
  expect(res.status).toBe(201);
  return res.body.order as { id: string; pickup: { token: string } };
};
const move = async (orderId: string, status: OrderStatus, by: TestUser = staffA) => {
  const res = await moveOrder(api(), store.a, orderId, status).set(auth(by));
  expect(res.status).toBe(200);
};

/** The order's event of `type`, as the queue delivers it. */
async function eventOf(orderId: string, type: string): Promise<DomainEvent<unknown>> {
  const { data } = await supabaseAdmin
    .from('domain_events')
    .select('id, type, aggregate_id, store_id, payload, actor, request_id, occurred_at')
    .eq('aggregate_id', orderId)
    .eq('type', type)
    .single()
    .throwOnError();
  return {
    eventId: data.id,
    type: data.type,
    aggregateId: data.aggregate_id,
    storeId: data.store_id,
    payload: data.payload,
    actor: data.actor as DomainEvent<unknown>['actor'],
    requestId: data.request_id,
    occurredAt: data.occurred_at,
  };
}
const handle = (event: DomainEvent<unknown>) =>
  notifyHandler.handle(
    { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );
const rowsFor = async (orderId: string) => {
  const { data } = await supabaseAdmin
    .from('notifications')
    .select('id, user_id, type, title, body, data')
    .eq('data->>orderId', orderId)
    .throwOnError();
  return data;
};
/** The push.send messages queued for these notifications, oldest first. */
const pushesFor = (notificationIds: string[]) =>
  notificationIds.length === 0
    ? []
    : localSql<{ msg_id: number; message: DomainEvent<{ subscriptionId: string }> }>(
        `select msg_id, message from pgmq.q_q_notifications
          where message->>'type' = 'push.send'
            and message->'payload'->>'notificationId' in (${notificationIds.map((id) => `'${id}'`).join(',')})
          order by msg_id`,
      );
const subscribe = async (
  user: TestUser,
  endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
) => {
  const res = await api()
    .post('/api/me/push-subscriptions')
    .set(auth(user))
    .send({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
  expect(res.status).toBe(201);
  return { id: res.body.subscription.id as string, endpoint };
};
const setPushFlag = async (enabled: boolean) => {
  await supabaseAdmin
    .from('feature_flags')
    .update({ enabled, rules: enabled ? { storeIds: [store.a] } : {} })
    .eq('key', 'notifications_push')
    .throwOnError();
  invalidate('feature_flags');
};

beforeAll(async () => {
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .insert({ name: 'Notify', slug: `notify-${tag}`, status: 'ACTIVE' })
    .select('id')
    .single()
    .throwOnError();
  brandId = brand.id;
  for (const key of ['a', 'b'] as const) {
    const { data } = await supabaseAdmin
      .from('stores')
      .insert({
        name: `Notify ${key}`,
        slug: `notify-${key}-${tag}`,
        brand_id: brandId,
        status: 'ACTIVE',
        is_open: true,
        tagline: 'Test',
        description: 'A store for notifications.test.ts',
      })
      .select('id')
      .single()
      .throwOnError();
    store[key] = data.id;
    const { data: row } = await supabaseAdmin
      .from('menu_items')
      .insert({
        store_id: store[key],
        name: `Item ${key}`,
        description: 'Test',
        category: 'Test',
        image_url: '/images/x.jpg',
        price_paise: 1000,
        stock_quantity: 500,
      })
      .select('id')
      .single()
      .throwOnError();
    item[key] = row.id;
  }
  owner = await createBrandOwner(brandId);
  staffA = await createStoreMember(store.a, 'STAFF');
  staffB = await createStoreMember(store.b, 'STAFF');
  customer = await createTestUser();
  other = await createTestUser();
  users.push(owner, staffA, staffB, customer, other);
}, 60_000);

afterEach(async () => {
  usePushSender(null);
  await setPushFlag(false);
});

afterAll(async () => {
  localExec(
    `delete from pgmq.q_q_notifications where message->>'type' = 'pickup.reminder'
       and message->>'storeId' in (${Object.values(store)
         .map((id) => `'${id}'`)
         .join(',')})`,
  );
  localExec(
    `delete from pgmq.q_q_notifications where message->>'type' = 'push.send'
       and message->'payload'->>'notificationId' in (
         select id::text from public.notifications where user_id in (${users.map((u) => `'${u.id}'`).join(',')}))`,
  );
  await deleteTestStores(Object.values(store), [brandId], users);
});

describe('order events become notifications', () => {
  it("tells the customer and the store's people about a new order, once however often the event arrives", async () => {
    const order = await place();
    const placed = await eventOf(order.id, 'order.placed');
    await handle(placed);
    await handle(placed);
    const rows = await rowsFor(order.id);
    expect(rows.map((row) => [row.user_id, row.type]).sort()).toEqual(
      [
        [customer.id, 'order.confirmed'],
        [owner.id, 'order.new'],
        [staffA.id, 'order.new'],
      ].sort(),
    );
    // Store B's staff work for the same brand, not at this store.
    expect(rows.some((row) => row.user_id === staffB.id)).toBe(false);
    const fresh = rows.find((row) => row.user_id === staffA.id);
    expect(fresh?.title).toBe(`New order ${order.pickup.token}`);
    expect(fresh?.data).toEqual({ path: `/staff/notify-a-${tag}`, orderId: order.id });
  });

  it('tells the store nothing when a pre-order is paid: the run-closed notice does, at its cutoff (P7-B.5)', async () => {
    const order = await place();
    const { run } = await testRun();
    await supabaseAdmin
      .from('orders')
      .update({
        window_run_id: run.id,
        pickup_from: '2020-01-01T14:00:00Z',
        pickup_until: '2020-01-01T15:00:00Z',
      })
      .eq('id', order.id)
      .throwOnError();
    await handle(await eventOf(order.id, 'order.placed'));
    const rows = await rowsFor(order.id);
    // Back to an ordinary order, so the run can be deleted when the test ends.
    await supabaseAdmin
      .from('orders')
      .update({ window_run_id: null, pickup_from: null, pickup_until: null })
      .eq('id', order.id)
      .throwOnError();
    expect(rows.map((row) => [row.user_id, row.type])).toEqual([[customer.id, 'order.confirmed']]);
  });

  // P7-B.5: close_order_window_runs's notice goes to the store's people, in the inbox only (a push names an order).
  /** A store A window and its one run, on a past day (P7-B.5); both deleted when the test ends. */
  async function testRun() {
    const { data: window } = await supabaseAdmin
      .from('order_windows')
      .insert({
        store_id: store.a,
        name: 'Ramen night',
        once_on: '2020-01-01',
        cutoff_at: '17:00',
        pickup_from: '19:30',
        pickup_until: '20:30',
      })
      .select('id')
      .single()
      .throwOnError();
    onTestFinished(async () => {
      await supabaseAdmin.from('order_windows').delete().eq('id', window.id).throwOnError();
    });
    const { data: run } = await supabaseAdmin
      .from('order_window_runs')
      .insert({
        window_id: window.id,
        store_id: store.a,
        occurrence_on: '2020-01-01',
        pickup_on: '2020-01-01',
        opens_at: '2020-01-01T08:00:00Z',
        cutoff_at: '2020-01-01T11:30:00Z',
        pickup_from: '2020-01-01T14:00:00Z',
        pickup_until: '2020-01-01T15:00:00Z',
        // Its close sweep ran: a close notice is only sent for a run that is still closed.
        closed_at: '2020-01-01T11:30:01Z',
      })
      .select('id')
      .single()
      .throwOnError();
    return { window, run };
  }

  it("tells the store's people a pre-order run closed, once however often the event arrives", async () => {
    const { window, run } = await testRun();
    const closed: DomainEvent<unknown> = {
      eventId: randomUUID(),
      type: 'order_window.closed',
      aggregateId: run.id,
      storeId: store.a,
      payload: {
        windowId: window.id,
        name: 'Ramen night',
        orders: 3,
        pickupFrom: '2020-01-01T14:00:00Z',
      },
      actor: { type: 'SCHEDULER' },
      requestId: null,
      occurredAt: new Date().toISOString(),
    };
    await handle(closed);
    await handle(closed);
    const { data: rows } = await supabaseAdmin
      .from('notifications')
      .select('id, user_id, type, title')
      .eq('data->>windowRunId', run.id)
      .throwOnError();
    expect(rows.map((row) => [row.user_id, row.type]).sort()).toEqual(
      [
        [owner.id, 'preorder.closed'],
        [staffA.id, 'preorder.closed'],
      ].sort(),
    );
    expect(rows[0]?.title).toBe('Ramen night has closed');
    expect(await pushesFor(rows.map((row) => row.id))).toEqual([]);
  });

  it("names the token when it is ready, and says nothing for a ready event once it's collected", async () => {
    const order = await place();
    await move(order.id, 'PREPARING');
    await move(order.id, 'READY');
    await handle(await eventOf(order.id, 'order.ready'));
    const ready = (await rowsFor(order.id)).find((row) => row.type === 'order.ready');
    expect(ready).toMatchObject({
      user_id: customer.id,
      title: `${order.pickup.token} is ready at the counter`,
    });

    const late = await place();
    await move(late.id, 'PREPARING');
    await move(late.id, 'READY');
    await move(late.id, 'COLLECTED');
    await handle(await eventOf(late.id, 'order.ready'));
    expect(await rowsFor(late.id)).toEqual([]);
  });

  it('says nothing about an event older than ten minutes', async () => {
    const order = await place();
    const placed = await eventOf(order.id, 'order.placed');
    await handle({ ...placed, occurredAt: new Date(Date.now() - 11 * 60 * 1000).toISOString() });
    expect(await rowsFor(order.id)).toEqual([]);
  });

  it('tells the customer when the store cancels, not when they cancel themselves', async () => {
    const byStore = await place();
    await move(byStore.id, 'CANCELLED');
    await handle(await eventOf(byStore.id, 'order.cancelled'));
    expect((await rowsFor(byStore.id)).map((row) => row.type)).toEqual(['order.cancelled']);

    // No customer cancel route yet (P5): the same event, as if the customer had cancelled it.
    const byCustomer = await place();
    await move(byCustomer.id, 'CANCELLED');
    const event = await eventOf(byCustomer.id, 'order.cancelled');
    await handle({ ...event, actor: { type: 'USER', id: customer.id } });
    expect(await rowsFor(byCustomer.id)).toEqual([]);
  });
});

describe('the promise and the pickup window (P5.9)', () => {
  /** The pickup.reminder messages queued for this order, with the second they become visible. */
  const remindersFor = (orderId: string) =>
    localSql<{ msg_id: number; vt: string; message: DomainEvent<unknown> }>(
      `select msg_id, vt, message from pgmq.q_q_notifications
        where message->>'type' = 'pickup.reminder' and message->>'aggregateId' = '${orderId}'
        order by msg_id`,
    );
  const deadlineOf = async (orderId: string) => {
    const { data } = await supabaseAdmin
      .from('orders')
      .select('sla_deadline, pickup_deadline')
      .eq('id', orderId)
      .single()
      .throwOnError();
    return data;
  };
  const minuteAfter = (iso: string | null) =>
    new Date(Date.parse(iso ?? '') + 60 * 1000).toISOString();

  it('tells the customer when the café is late, once, with a full refund to cancel for', async () => {
    const order = await place();
    const { sla_deadline } = await deadlineOf(order.id);
    await supabaseAdmin
      .rpc('detect_sla_breaches', { p_now: minuteAfter(sla_deadline), p_limit: 500 })
      .throwOnError();
    const breached = await eventOf(order.id, 'order.sla_breached');
    await handle(breached);
    await handle(breached);
    const rows = await rowsFor(order.id);
    expect(rows.filter((row) => row.type === 'order.late')).toEqual([
      expect.objectContaining({
        user_id: customer.id,
        title: `${order.pickup.token} is running late`,
        body: 'Notify a is behind. Cancel for a full refund, or keep waiting.',
      }),
    ]);
  });

  it('queues a reminder for ten minutes before the window ends, sent once and only while still READY', async () => {
    const order = await place();
    await move(order.id, 'PREPARING');
    await move(order.id, 'READY');
    const ready = await eventOf(order.id, 'order.ready');
    await handle(ready);
    await handle(ready);
    const queued = remindersFor(order.id);
    // A repeat of order.ready queues the same reminder (same event id), which makes one row.
    expect(queued).toHaveLength(2);
    expect(new Set(queued.map((q) => q.message.eventId)).size).toBe(1);
    const { pickup_deadline } = await deadlineOf(order.id);
    const remindAt = Date.parse(pickup_deadline ?? '') - 10 * 60 * 1000;
    expect(Math.abs(Date.parse(queued[0]?.vt ?? '') - remindAt)).toBeLessThan(5 * 1000);

    for (const { message } of queued) await handle(message);
    expect((await rowsFor(order.id)).filter((row) => row.type === 'pickup.reminder')).toEqual([
      expect.objectContaining({
        user_id: customer.id,
        title: `${order.pickup.token} is still waiting for you`,
      }),
    ]);

    // Collected before the reminder came due: it says nothing.
    const collected = await place();
    await move(collected.id, 'PREPARING');
    await move(collected.id, 'READY');
    await handle(await eventOf(collected.id, 'order.ready'));
    await move(collected.id, 'COLLECTED');
    const pending = remindersFor(collected.id);
    expect(pending).toHaveLength(1);
    for (const { message } of pending) await handle(message);
    expect((await rowsFor(collected.id)).some((row) => row.type === 'pickup.reminder')).toBe(false);
  });

  it('queues no reminder when the window is too short to leave a minute before it', async () => {
    localExec(`update public.stores set pickup_window_minutes = 10 where id = '${store.a}'`);
    onTestFinished(() =>
      localExec(`update public.stores set pickup_window_minutes = 30 where id = '${store.a}'`),
    );
    const order = await place();
    await move(order.id, 'PREPARING');
    await move(order.id, 'READY');
    await handle(await eventOf(order.id, 'order.ready'));
    expect(remindersFor(order.id)).toEqual([]);
  });

  it('tells the customer an uncollected order expired and the café was paid', async () => {
    const order = await place();
    await move(order.id, 'PREPARING');
    await move(order.id, 'READY');
    const { pickup_deadline } = await deadlineOf(order.id);
    await supabaseAdmin
      .rpc('expire_pickup_windows', { p_now: minuteAfter(pickup_deadline), p_limit: 500 })
      .throwOnError();
    await handle(await eventOf(order.id, 'order.expired'));
    expect((await rowsFor(order.id)).filter((row) => row.type === 'order.expired')).toEqual([
      expect.objectContaining({
        user_id: customer.id,
        title: `${order.pickup.token} wasn't collected`,
      }),
    ]);
  });
});

describe('the inbox', () => {
  it("returns the caller's own rows, newest first, in pages, and marks them read", async () => {
    const before = await api().get('/api/me/notifications').set(auth(other));
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ notifications: [], nextCursor: null });

    const order = await place();
    await handle(await eventOf(order.id, 'order.placed'));
    const mine = await api().get('/api/me/notifications').set(auth(customer));
    const first = mine.body.notifications[0];
    expect(first).toMatchObject({
      type: 'order.confirmed',
      path: `/orders/${order.id}`,
      read: false,
    });
    expect(Object.keys(first).sort()).toEqual(
      ['body', 'createdAt', 'id', 'path', 'read', 'title', 'type'].sort(),
    );
    // Someone else's are never in anyone's inbox.
    expect((await api().get('/api/me/notifications').set(auth(other))).body.notifications).toEqual(
      [],
    );

    expect((await api().post('/api/me/notifications/read').set(auth(customer))).status).toBe(204);
    const after = await api().get('/api/me/notifications').set(auth(customer));
    expect(after.body.notifications.every((row: { read: boolean }) => row.read)).toBe(true);
  });

  it('pages rows that share one instant without losing any', async () => {
    const at = new Date(Date.now() - 60 * 1000).toISOString();
    const rows = Array.from({ length: 21 }, (_, i) => ({
      user_id: staffB.id,
      event_id: randomUUID(),
      type: 'order.new',
      title: `Tie ${i}`,
      body: 'Test',
      data: { path: '/staff', orderId: randomUUID() },
      created_at: at,
    }));
    await supabaseAdmin.from('notifications').insert(rows).throwOnError();
    const first = await api().get('/api/me/notifications').set(auth(staffB));
    const second = await api()
      .get('/api/me/notifications')
      .query({ cursor: first.body.nextCursor })
      .set(auth(staffB));
    const titles = [...first.body.notifications, ...second.body.notifications].map(
      (row: { title: string }) => row.title,
    );
    expect(new Set(titles).size).toBe(21);
    expect(second.body.nextCursor).toBeNull();
  });

  it('pages by cursor, newest first', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({
      user_id: other.id,
      event_id: randomUUID(),
      type: 'order.ready',
      title: `Row ${i}`,
      body: 'Test',
      data: { path: '/orders', orderId: randomUUID() },
      created_at: new Date(Date.now() - (21 - i) * 1000).toISOString(),
    }));
    await supabaseAdmin.from('notifications').insert(rows).throwOnError();
    const first = await api().get('/api/me/notifications').set(auth(other));
    expect(first.body.notifications).toHaveLength(20);
    expect(first.body.notifications[0].title).toBe('Row 20');
    const second = await api()
      .get('/api/me/notifications')
      .query({ cursor: first.body.nextCursor })
      .set(auth(other));
    expect(second.body).toMatchObject({ nextCursor: null });
    expect(second.body.notifications.map((row: { title: string }) => row.title)).toEqual(['Row 0']);
  });

  it('refuses a signed-out caller and a cursor that is not a timestamp', async () => {
    expect((await api().get('/api/me/notifications')).status).toBe(401);
    expectError(
      await api().get('/api/me/notifications').query({ cursor: 'x' }).set(auth(other)),
      400,
      'VALIDATION_ERROR',
    );
    // The right shape, a date that does not exist: refused here, never a 500 from Postgres.
    for (const at of ['2026-02-30T00:00:00Z', '2026-12-03T25:00:00Z']) {
      expectError(
        await api()
          .get('/api/me/notifications')
          .query({ cursor: `${at}|${randomUUID()}` })
          .set(auth(other)),
        400,
        'VALIDATION_ERROR',
      );
    }
  });
});

describe('push subscriptions', () => {
  it('refuses keys that are not exactly a P-256 public key and a 16-byte secret', async () => {
    for (const keys of [
      { p256dh: 'B'.repeat(86), auth: 'a'.repeat(22) },
      { p256dh: 'B'.repeat(87), auth: 'a'.repeat(21) },
    ]) {
      const res = await api()
        .post('/api/me/push-subscriptions')
        .set(auth(other))
        .send({ endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, keys });
      expectError(res, 400, 'VALIDATION_ERROR');
    }
  });

  // Deleted, not revoked: a revoked row stayed for good, so made-up endpoints grew the table (security scan F8).
  it('keeps ten devices per account, deleting the least recently seen', async () => {
    await supabaseAdmin.from('push_subscriptions').delete().eq('user_id', other.id).throwOnError();
    const devices = [];
    for (let i = 0; i < 11; i += 1) devices.push(await subscribe(other));
    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id, revoked_at')
      .eq('user_id', other.id)
      .throwOnError();
    expect(data).toHaveLength(10);
    expect(data.every((row) => row.revoked_at === null)).toBe(true);
    expect(data.map((row) => row.id)).not.toContain(devices[0]?.id);
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/x'],
    ['an unlisted host', 'https://push.example.com/x'],
    ['a loopback address', 'https://127.0.0.1/x'],
    ['a private address', 'https://10.0.0.5/x'],
    ['a port', 'https://fcm.googleapis.com:8443/x'],
    ['a host that only ends like a push service', 'https://evilpush.apple.com/x'],
  ])('refuses %s, and stores nothing', async (_name, endpoint) => {
    const res = await api()
      .post('/api/me/push-subscriptions')
      .set(auth(other))
      .send({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
    expectError(res, 400, 'VALIDATION_ERROR');
    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id')
      .eq('endpoint', endpoint)
      .throwOnError();
    expect(data).toEqual([]);
  });

  it('re-binds an endpoint posted by another account to that account', async () => {
    const first = await subscribe(other);
    const second = await subscribe(customer, first.endpoint);
    expect(second.id).toBe(first.id);
    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('user_id')
      .eq('id', first.id)
      .single()
      .throwOnError();
    expect(data.user_id).toBe(customer.id);
    // Now it is the customer's: the first account cannot remove it.
    expectError(
      await api().delete(`/api/me/push-subscriptions/${first.id}`).set(auth(other)),
      404,
      'NOT_FOUND',
    );
    expect(
      (await api().delete(`/api/me/push-subscriptions/${first.id}`).set(auth(customer))).status,
    ).toBe(204);
  });
});

describe('Web Push', () => {
  /** An order made ready with push on and two devices for the customer; returns its "ready" notification's pushes. */
  async function readyWithPush() {
    fake = fakePushSender();
    usePushSender(fake);
    await supabaseAdmin
      .from('push_subscriptions')
      .delete()
      .eq('user_id', customer.id)
      .throwOnError();
    await setPushFlag(true);
    const devices = [await subscribe(customer), await subscribe(customer)];
    const order = await place();
    await move(order.id, 'PREPARING');
    await move(order.id, 'READY');
    const ready = await eventOf(order.id, 'order.ready');
    await handle(ready);
    await handle(ready);
    const notification = (await rowsFor(order.id)).find((row) => row.type === 'order.ready');
    if (!notification) throw new Error('no ready notification');
    return { order, devices, notification, pushes: pushesFor([notification.id]) };
  }

  it('queues one push per device per event however often the event arrives, and sends title, body and path only', async () => {
    const { devices, notification, pushes } = await readyWithPush();
    expect(pushes.map((push) => push.message.payload.subscriptionId).sort()).toEqual(
      devices.map((device) => device.id).sort(),
    );
    for (const push of pushes) await handle(push.message);
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[0]?.message).toEqual({
      id: notification.id,
      title: notification.title,
      body: notification.body,
      path: (notification.data as { path: string }).path,
    });
  });

  it('lets the push service hold a retried push only for what is left of its ten minutes', async () => {
    const { pushes } = await readyWithPush();
    const late = pushes[0]?.message;
    if (!late) throw new Error('no push queued');
    await handle({ ...late, occurredAt: new Date(Date.now() - 9 * 60 * 1000).toISOString() });
    const ttl = fake.sent[0]?.ttlSeconds ?? 0;
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('retries a failing device alone, and the other is sent once', async () => {
    const { devices, pushes } = await readyWithPush();
    const failing = devices[0]?.endpoint;
    fake.answer = (target) =>
      target.endpoint === failing
        ? new IntegrationError('webpush', 'send', true, { cause: new Error('503') })
        : 'sent';
    const outcomes = await Promise.allSettled(pushes.map((push) => handle(push.message)));
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(fake.sent.filter((sent) => sent.target.endpoint !== failing)).toHaveLength(1);
  });

  it('revokes a gone endpoint and never tries it again', async () => {
    const { devices, notification, pushes } = await readyWithPush();
    const gone = devices[0];
    fake.answer = (target) => (target.endpoint === gone?.endpoint ? 'gone' : 'sent');
    for (const push of pushes) await handle(push.message);
    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('revoked_at')
      .eq('id', gone?.id ?? '')
      .single()
      .throwOnError();
    expect(data.revoked_at).not.toBeNull();
    fake.sent = [];
    for (const push of pushesFor([notification.id])) await handle(push.message);
    expect(fake.sent.map((sent) => sent.target.endpoint)).not.toContain(gone?.endpoint);
  });

  it('sends nothing to a device that moved to another account before the job ran', async () => {
    const { devices, pushes } = await readyWithPush();
    const moved = devices[0];
    await subscribe(other, moved?.endpoint);
    for (const push of pushes) await handle(push.message);
    expect(fake.sent.map((sent) => sent.target.endpoint)).not.toContain(moved?.endpoint);
    expect(fake.sent).toHaveLength(1);
  });

  it('sends nothing for a ready push when the order was collected before the job ran', async () => {
    const { order, pushes } = await readyWithPush();
    await move(order.id, 'COLLECTED');
    for (const push of pushes) await handle(push.message);
    expect(fake.sent).toEqual([]);
  });

  it('queues nothing when the flag is off or the keys are missing, and the inbox row is still written', async () => {
    await subscribe(customer);
    // The flag on but no sender: no VAPID keys, whatever this machine's .env says.
    const keys = {
      VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
      VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: env.VAPID_SUBJECT,
    };
    Object.assign(env, {
      VAPID_PUBLIC_KEY: undefined,
      VAPID_PRIVATE_KEY: undefined,
      VAPID_SUBJECT: undefined,
    });
    onTestFinished(() => {
      Object.assign(env, keys);
    });
    await setPushFlag(true);
    const noKeys = await place();
    await move(noKeys.id, 'PREPARING');
    await move(noKeys.id, 'READY');
    await handle(await eventOf(noKeys.id, 'order.ready'));
    // A sender but the flag off.
    usePushSender(fakePushSender());
    await setPushFlag(false);
    const flagOff = await place();
    await move(flagOff.id, 'PREPARING');
    await move(flagOff.id, 'READY');
    await handle(await eventOf(flagOff.id, 'order.ready'));
    const rows = [...(await rowsFor(noKeys.id)), ...(await rowsFor(flagOff.id))];
    expect(rows.filter((row) => row.type === 'order.ready')).toHaveLength(2);
    expect(pushesFor(rows.map((row) => row.id))).toEqual([]);
  });
});

describe('gaps: auth, validation and ownership', () => {
  const validKeys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  const fcm = () => `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;

  it.each([
    ['GET', '/api/me/notifications'],
    ['POST', '/api/me/notifications/read'],
    ['POST', '/api/me/push-subscriptions'],
    ['DELETE', `/api/me/push-subscriptions/${randomUUID()}`],
  ])('%s %s refuses a missing and a garbage token', async (method, path) => {
    for (const header of [undefined, 'Bearer garbage']) {
      const req = api()[method.toLowerCase() as 'get' | 'post' | 'delete'](path);
      expectError(await (header ? req.set('Authorization', header) : req), 401, 'UNAUTHORIZED');
    }
  });

  it('refuses a malformed id (400) and an unknown id (404) on DELETE', async () => {
    expectError(
      await api().delete('/api/me/push-subscriptions/not-a-uuid').set(auth(other)),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await api().delete(`/api/me/push-subscriptions/${randomUUID()}`).set(auth(other)),
      404,
      'NOT_FOUND',
    );
  });

  it.each([
    ['p256dh with a "+"', { ...validKeys, p256dh: `${'B'.repeat(86)}+` }],
    ['p256dh with a "/"', { ...validKeys, p256dh: `${'B'.repeat(86)}/` }],
    ['p256dh too short', { ...validKeys, p256dh: 'B'.repeat(19) }],
    ['auth with a space', { ...validKeys, auth: 'a'.repeat(7) + ' ' }],
    ['auth too short', { ...validKeys, auth: 'a'.repeat(7) }],
  ])('refuses %s', async (_name, keys) => {
    expectError(
      await api()
        .post('/api/me/push-subscriptions')
        .set(auth(other))
        .send({ endpoint: fcm(), keys }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('refuses an endpoint over 1024 characters', async () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${'a'.repeat(1024)}`;
    expectError(
      await api()
        .post('/api/me/push-subscriptions')
        .set(auth(other))
        .send({ endpoint, keys: validKeys }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it("marks only the caller's rows read", async () => {
    const rows = [customer, other].map((user) => ({
      user_id: user.id,
      event_id: randomUUID(),
      type: 'order.ready',
      title: 'Read me',
      body: 'Test',
      data: { path: '/orders', orderId: randomUUID() },
    }));
    await supabaseAdmin.from('notifications').insert(rows).throwOnError();
    expect((await api().post('/api/me/notifications/read').set(auth(customer))).status).toBe(204);
    const { data } = await supabaseAdmin
      .from('notifications')
      .select('user_id, read_at')
      .in(
        'event_id',
        rows.map((row) => row.event_id),
      )
      .throwOnError();
    expect(data.find((row) => row.user_id === customer.id)?.read_at).not.toBeNull();
    expect(data.find((row) => row.user_id === other.id)?.read_at).toBeNull();
  });
});

describe('gaps: the SQL functions', () => {
  const create = (eventId: string, userId: string) =>
    supabaseAdmin.rpc('create_notification', {
      p_user_id: userId,
      p_store_id: store.a,
      p_event_id: eventId,
      p_type: 'order.ready',
      p_title: 'Title',
      p_body: 'Body',
      p_data: { path: '/orders' },
      p_push: false,
      p_occurred_at: new Date().toISOString(),
    });

  it('create_notification returns true once, then false for the same event and user', async () => {
    const eventId = randomUUID();
    expect((await create(eventId, other.id)).data).toBe(true);
    expect((await create(eventId, other.id)).data).toBe(false);
    // Another user, same event: a new row.
    expect((await create(eventId, customer.id)).data).toBe(true);
    const { data } = await supabaseAdmin
      .from('notifications')
      .select('id')
      .eq('event_id', eventId)
      .throwOnError();
    expect(data).toHaveLength(2);
  });

  it('purge_notifications deletes only rows older than 30 days, measured from p_now', async () => {
    const now = Date.parse('2020-01-31T12:00:00Z');
    const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
    const base = { user_id: other.id, type: 'order.ready', title: 'Old', body: 'Test' };
    const rows = [
      { ...base, event_id: randomUUID(), created_at: at(31) },
      { ...base, event_id: randomUUID(), created_at: at(29) },
    ];
    await supabaseAdmin.from('notifications').insert(rows).throwOnError();
    const { data: count } = await supabaseAdmin
      .rpc('purge_notifications', { p_now: new Date(now).toISOString() })
      .throwOnError();
    // A past p_now: only our 2020 rows can be older than 30 days of it, so nothing else in the shared database is lost.
    const { data } = await supabaseAdmin
      .from('notifications')
      .select('event_id')
      .in(
        'event_id',
        rows.map((row) => row.event_id),
      )
      .throwOnError();
    expect(data.map((row) => row.event_id)).toEqual([rows[1]?.event_id]);
    expect(count).toBe(1);
  });
});
