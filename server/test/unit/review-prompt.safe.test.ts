// The rating prompt (P7.5): queued 30 minutes after order.collected, and at send time written only for an order with no
// review while reviews are on for its customer. The database is faked: what is under test is the decision.
import { pino } from 'pino';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as NotificationService from '../../src/services/notification.service';

const orderHasReview = vi.hoisted(() => vi.fn<(orderId: string) => Promise<boolean>>());
const isEnabled = vi.hoisted(() => vi.fn<(key: string) => Promise<boolean>>());
const rpc = vi.hoisted(() => vi.fn());
const order = vi.hoisted(() => ({ row: {} as Record<string, unknown> }));

vi.mock('../../src/services/review.service', () => ({ orderHasReview }));
vi.mock('../../src/services/flags.service', () => ({ isEnabled }));
vi.mock('../../src/utils/supabase', async (importOriginal) => {
  // Every orders read answers the one row under test; every rpc is recorded.
  const chain: Record<string, unknown> = {};
  for (const step of ['select', 'eq', 'maybeSingle']) chain[step] = () => chain;
  chain.throwOnError = async () => ({ data: order.row });
  return {
    ...(await importOriginal<typeof import('../../src/utils/supabase')>()),
    supabaseAdmin: {
      from: () => chain,
      rpc: (...args: unknown[]) => {
        rpc(...args);
        return { throwOnError: async () => ({ data: 'notification-1' }) };
      },
    },
  };
});

let notifyOrderEvent: typeof NotificationService.notifyOrderEvent;
let scheduleReviewPrompt: typeof NotificationService.scheduleReviewPrompt;
beforeAll(async () => {
  vi.resetModules();
  ({ notifyOrderEvent, scheduleReviewPrompt } =
    await import('../../src/services/notification.service.js'));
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
    expect(isEnabled).toHaveBeenCalledWith('reviews', { storeId: 'store-1', userId: 'user-1' });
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

describe('scheduleReviewPrompt', () => {
  it('queues review.prompt 30 minutes after order.collected, with an id derived from the event', async () => {
    const now = Date.parse('2026-12-25T10:00:00Z');
    expect(await scheduleReviewPrompt(event('order.collected'), log, now)).toBe(true);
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
    await scheduleReviewPrompt(event('order.collected'), log, now);
    const [[, second]] = rpc.mock.calls as [[string, { p_message: { eventId: string } }]];
    // A repeat of order.collected queues the same id: create_notification keeps one row.
    expect(second.p_message.eventId).toBe(first.p_message.eventId);
  });

  it('queues nothing for an order that is not collected', async () => {
    order.row = { ...order.row, status: 'READY' };
    expect(await scheduleReviewPrompt(event('order.collected'), log)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
