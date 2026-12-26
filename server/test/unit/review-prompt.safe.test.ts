// The rating prompt (P7.5): queued 30 minutes after order.collected, and at send time written only for an order with no
// review while reviews are on for its customer. The database is faked: what is under test is the decision.
import { pino } from 'pino';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as NotificationService from '../../src/services/notification.service';
import type * as PushService from '../../src/services/push.service';

const orderHasReview = vi.hoisted(() => vi.fn<(orderId: string) => Promise<boolean>>());
const isEnabled = vi.hoisted(() => vi.fn<(key: string) => Promise<boolean>>());
const rpc = vi.hoisted(() => vi.fn());
const order = vi.hoisted(() => ({ row: {} as Record<string, unknown> }));
// The customer's profile carries deleted_at once delete_own_account has run: a read filtering on it then finds nothing.
const profile = vi.hoisted(() => ({ deleted: false }));
const send = vi.hoisted(() => vi.fn(async () => 'sent'));

vi.mock('../../src/integrations/push', () => ({ pushSender: () => ({ send }) }));

vi.mock('../../src/services/review.service', () => ({ orderHasReview }));
vi.mock('../../src/services/flags.service', () => ({ isEnabled }));
vi.mock('../../src/utils/supabase', async (importOriginal) => {
  // Every read answers its table's one row (orders: the row under test); every rpc is recorded.
  const rows: Record<string, unknown> = {
    profiles: { role: 'CUSTOMER' },
    notifications: {
      id: 'notification-1',
      user_id: 'user-1',
      store_id: 'store-1',
      type: 'review.prompt',
      title: 'How was your order?',
      body: 'Rate it.',
      data: { path: '/orders/x', orderId: 'x' },
    },
    push_subscriptions: { id: 'sub-1', user_id: 'user-1', revoked_at: null },
  };
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    let activeOnly = false;
    for (const step of ['select', 'eq', 'maybeSingle']) chain[step] = () => chain;
    chain.is = (column: string, value: unknown) => {
      if (column === 'deleted_at' && value === null) activeOnly = true;
      return chain;
    };
    chain.throwOnError = async () => ({
      data:
        table === 'profiles' && profile.deleted && activeOnly ? null : (rows[table] ?? order.row),
    });
    return chain;
  };
  return {
    ...(await importOriginal<typeof import('../../src/utils/supabase')>()),
    supabaseAdmin: {
      from,
      rpc: (...args: unknown[]) => {
        rpc(...args);
        return { throwOnError: async () => ({ data: 'notification-1' }) };
      },
    },
  };
});

let notifyOrderEvent: typeof NotificationService.notifyOrderEvent;
let scheduleReviewPrompt: typeof NotificationService.scheduleReviewPrompt;
let sendPush: typeof PushService.sendPush;
beforeAll(async () => {
  vi.resetModules();
  ({ notifyOrderEvent, scheduleReviewPrompt } =
    await import('../../src/services/notification.service.js'));
  ({ sendPush } = await import('../../src/services/push.service.js'));
});

const log = pino({ level: 'silent' });
const ORDER = '00000000-0000-4000-8000-000000000001';
const event = (type: string, occurredAt = new Date().toISOString()) => ({
  eventId: '00000000-0000-4000-8000-0000000000e1',
  type,
  aggregateId: ORDER,
  actor: null,
  requestId: 'req-1',
  occurredAt,
});

beforeEach(() => {
  rpc.mockClear();
  send.mockClear();
  order.row = {
    id: ORDER,
    user_id: 'user-1',
    store_id: 'store-1',
    status: 'COLLECTED',
    order_number: 7,
    pickup_token: 'A-007',
    store_name: 'Campus Cafe',
    estimated_ready_at: new Date().toISOString(),
    window_run_id: null,
    store: { slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
  };
  orderHasReview.mockResolvedValue(false);
  isEnabled.mockResolvedValue(true);
});

const written = () => rpc.mock.calls.filter(([name]) => name === 'create_notification');

describe('sending review.prompt', () => {
  it('writes one for a collected order with no review while reviews are on', async () => {
    expect(await notifyOrderEvent(event('review.prompt'), log)).toBe(1);
    expect(written()).toEqual([
      [
        'create_notification',
        expect.objectContaining({
          p_user_id: 'user-1',
          p_type: 'review.prompt',
          p_title: 'How was your order?',
          p_data: { path: `/orders/${ORDER}`, orderId: ORDER },
        }),
      ],
    ]);
    // With the role: a `reviews` flag limited to roles is off without it.
    expect(isEnabled).toHaveBeenCalledWith('reviews', {
      storeId: 'store-1',
      userId: 'user-1',
      role: 'CUSTOMER',
    });
  });

  it('writes nothing for a customer who deleted their account', async () => {
    profile.deleted = true;
    try {
      expect(await notifyOrderEvent(event('review.prompt'), log)).toBe(0);
    } finally {
      profile.deleted = false;
    }
  });

  it('writes nothing for an order already reviewed', async () => {
    orderHasReview.mockResolvedValue(true);
    expect(await notifyOrderEvent(event('review.prompt'), log)).toBe(0);
    expect(written()).toEqual([]);
  });

  it('writes nothing while reviews are off for the customer', async () => {
    isEnabled.mockImplementation(async (key) => key !== 'reviews');
    expect(await notifyOrderEvent(event('review.prompt'), log)).toBe(0);
    expect(written()).toEqual([]);
  });

  it('writes nothing for an order no longer collected (refunded away, say)', async () => {
    order.row = { ...order.row, status: 'CANCELLED' };
    expect(await notifyOrderEvent(event('review.prompt'), log)).toBe(0);
    expect(written()).toEqual([]);
  });
});

describe('pushing review.prompt', () => {
  const push = () =>
    sendPush(
      { notificationId: 'notification-1', subscriptionId: 'sub-1' },
      new Date().toISOString(),
      log,
    );

  it('sends while the order may still be reviewed', async () => {
    expect(await push()).toBe('sent');
  });

  it('sends nothing for an order reviewed since the prompt was written', async () => {
    orderHasReview.mockResolvedValue(true);
    expect(await push()).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('scheduleReviewPrompt', () => {
  it('queues review.prompt 30 minutes after order.collected, with an id derived from the event', async () => {
    const now = Date.parse('2026-12-25T10:00:00Z');
    const collected = event('order.collected', new Date(now).toISOString());
    expect(await scheduleReviewPrompt(collected, log, now)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('queue_send_delayed', {
      p_queue: 'q_notifications',
      p_message: expect.objectContaining({
        type: 'review.prompt',
        aggregateId: ORDER,
        storeId: 'store-1',
        occurredAt: '2026-12-25T10:30:00.000Z',
        eventId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-5/),
      }),
      p_delay_seconds: 1800,
    });
    const [[, first]] = rpc.mock.calls as [[string, { p_message: { eventId: string } }]];
    rpc.mockClear();
    await scheduleReviewPrompt(collected, log, now);
    const [[, second]] = rpc.mock.calls as [[string, { p_message: { eventId: string } }]];
    // A repeat of order.collected queues the same id: create_notification keeps one row.
    expect(second.p_message.eventId).toBe(first.p_message.eventId);
  });

  it.each([
    [20, 600],
    [35, 0],
  ])('counts from the collection when processed %i minutes late', async (late, delay) => {
    const collected = event('order.collected', '2026-12-25T10:00:00.000Z');
    const now = Date.parse(collected.occurredAt) + late * 60_000;
    expect(await scheduleReviewPrompt(collected, log, now)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('queue_send_delayed', {
      p_queue: 'q_notifications',
      p_message: expect.objectContaining({ occurredAt: '2026-12-25T10:30:00.000Z' }),
      p_delay_seconds: delay,
    });
  });

  it.each([40, 8 * 24 * 60])('queues nothing %i minutes after the collection', async (late) => {
    const collected = event('order.collected', '2026-12-25T10:00:00.000Z');
    const now = Date.parse(collected.occurredAt) + late * 60_000;
    expect(await scheduleReviewPrompt(collected, log, now)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('queues nothing for an order that is not collected', async () => {
    order.row = { ...order.row, status: 'READY' };
    expect(await scheduleReviewPrompt(event('order.collected'), log)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
