// The pure parts of notifications (P6.3): where a push may go, its Topic, the quiet rules, the templates' copy, and how
// the web-push adapter reads a push service's answer.
import type * as WebPush from 'web-push';
import { WebPushError } from 'web-push';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  isAllowedPushEndpoint,
  pushTopic,
  quietReason,
  RUN_CLOSED_EVENT,
  handledEventTypes,
  runClosedNotice,
  templateById,
  templatesFor,
} from '../../src/domain/notifications';
import type { PushSender } from '../../src/integrations/push/port';
import type { IntegrationError } from '../../src/utils/errors';

// web-push 4 is ESM only: its exports form a module namespace that cannot be spied on, so the send is mocked instead.
const send = vi.hoisted(() => vi.fn<typeof WebPush.sendNotification>());
vi.mock('web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof WebPush>()),
  sendNotification: send,
}));

describe('the push-service allowlist', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/abc',
    'https://fcm.googleapis.com:443/fcm/send/abc',
  ])('accepts %s', (endpoint) => expect(isAllowedPushEndpoint(endpoint)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/abc',
    'https://user:pass@fcm.googleapis.com/abc',
    'https://fcm.googleapis.com.evil.com/abc',
    'https://evilpush.apple.com/abc',
    'https://push.apple.com.evil.com/abc',
    'https://127.0.0.1/abc',
    'https://[::1]/abc',
    'https://169.254.169.254/latest',
    'https://localhost/abc',
    'not a url',
  ])('refuses %s', (endpoint) => expect(isAllowedPushEndpoint(endpoint)).toBe(false));
});

describe('the Topic', () => {
  it("is 32 characters of RFC 8030's URL-safe alphabet", () => {
    const topic = pushTopic('0b6a1f8e-3c2d-4e5f-8a9b-0c1d2e3f4a5b');
    expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe('quiet rules', () => {
  const ready = templateById('order.ready');
  if (!ready) throw new Error('no ready template');
  const now = Date.parse('2026-12-03T10:00:00Z');

  it('sends a fresh notification whose order is still where it was', () => {
    expect(
      quietReason(ready, { occurredAt: '2026-12-03T09:55:00Z', status: 'READY', now }),
    ).toBeNull();
  });

  it('drops one older than ten minutes', () => {
    expect(quietReason(ready, { occurredAt: '2026-12-03T09:49:59Z', status: 'READY', now })).toBe(
      'stale',
    );
  });

  it('drops one its order has moved past', () => {
    expect(
      quietReason(ready, { occurredAt: '2026-12-03T09:59:00Z', status: 'COLLECTED', now }),
    ).toBe('overtaken');
  });
});

describe('templates', () => {
  const order = {
    id: 'o1',
    orderNumber: 1042,
    pickupToken: 'A-017',
    storeName: 'Campus Cafe',
    storeSlug: 'campus-cafe',
    // 11:05 UTC is 4:35 PM in India.
    estimatedReadyAt: '2026-12-19T11:05:00.000Z',
    timezone: 'Asia/Kolkata',
    preorder: false,
  };

  // A reminder can arrive late and a counter order expires unpaid: neither push may claim time left or a payment.
  it('the pickup pushes promise no time left and no payment', () => {
    for (const id of ['pickup.reminder', 'order.expired']) {
      const body = templateById(id)?.render(order).body ?? '';
      expect(body).toContain('Campus Cafe');
      expect(body).not.toMatch(/\d+ minutes?|paid/);
    }
  });

  it('gives the confirmation, the outcome and the pickup updates, and only those, a WhatsApp template (P7-B.3a)', () => {
    const whatsapp = [
      'order.placed',
      'order.awaiting_acceptance',
      'order.accepted',
      'order.rejected',
      'order.ready',
      'order.cancelled',
    ].flatMap((event) =>
      templatesFor(event).map((t) => [t.id, t.whatsapp?.name, t.whatsapp?.params(order)]),
    );
    expect(whatsapp).toEqual([
      ['order.confirmed', 'order_confirmed', ['A-017', 'Campus Cafe', '4:35 PM']],
      ['order.new', undefined, undefined],
      ['order.to_accept', undefined, undefined],
      ['order.waiting', undefined, undefined],
      // With acceptance_flow on, the acceptance is the confirmation: the same approved template.
      ['order.accepted', 'order_confirmed', ['A-017', 'Campus Cafe', '4:35 PM']],
      ['order.rejected', 'order_rejected', ['A-017', 'Campus Cafe']],
      ['order.ready', 'order_ready', ['A-017', 'Campus Cafe']],
      ['order.cancelled', 'order_cancelled', ['A-017', 'Campus Cafe']],
    ]);
  });

  it('dates a pre-order2019s pickup in its confirmation: it is often another day (P7-B.5)', () => {
    const confirmed = templateById('order.confirmed')?.whatsapp?.params({
      ...order,
      preorder: true,
    });
    expect(confirmed).toEqual(['A-017', 'Campus Cafe', '19 Dec, 4:35 PM']);
  });

  it('tells the customer and the store about a placed order; the customer is not pushed', () => {
    expect(templatesFor('order.placed').map((t) => [t.id, t.audience, t.push])).toEqual([
      ['order.confirmed', 'customer', false],
      ['order.new', 'store', true],
    ]);
  });

  it('names the token, or the order number for an order placed before tokens', () => {
    expect(templateById('order.ready')?.render(order).title).toBe('A-017 is ready at the counter');
    expect(templateById('order.ready')?.render({ ...order, pickupToken: null }).title).toBe(
      '#1042 is ready at the counter',
    );
  });

  // Acceptance (P5.5): with acceptance_flow on a paid order raises order.awaiting_acceptance instead of order.placed,
  // so the store's push and the customer's confirmation come from these.
  it('asks the store to accept, tells the customer they wait, then confirms or says it could not be made', () => {
    expect(
      templatesFor('order.awaiting_acceptance').map((t) => [t.id, t.audience, t.push, t.while]),
    ).toEqual([
      ['order.to_accept', 'store', true, ['AWAITING_ACCEPTANCE']],
      ['order.waiting', 'customer', false, ['AWAITING_ACCEPTANCE']],
    ]);
    expect(templateById('order.to_accept')?.render(order).title).toBe('Accept order A-017');
    expect(templatesFor('order.accepted').map((t) => [t.id, t.audience, t.push])).toEqual([
      ['order.accepted', 'customer', true],
    ]);
    expect(templateById('order.accepted')?.render(order).title).toBe('Order confirmed');
    const [rejected] = templatesFor('order.rejected');
    expect([rejected?.audience, rejected?.while]).toEqual(['customer', ['REJECTED']]);
    expect(rejected?.render(order)).toMatchObject({
      title: "Order A-017 couldn't be made",
      body: expect.stringContaining('refund is on its way'),
      path: '/orders/o1',
    });
  });

  // Pre-orders (P7-B.5): the customer is pushed before the pickup starts; the store is told when a run closes.
  it('reminds a pre-order’s customer of the pickup, while there is still something to collect', () => {
    expect(
      templatesFor('order.pickup_soon').map((t) => [t.id, t.audience, t.push, t.while]),
    ).toEqual([['preorder.pickup_soon', 'customer', true, ['PLACED', 'PREPARING', 'READY']]]);
    expect(templateById('preorder.pickup_soon')?.render(order)).toEqual({
      title: 'A-017: pickup from 4:35 PM',
      body: 'Pickup for your pre-order at Campus Cafe is from 4:35 PM.',
      path: '/orders/o1',
    });
  });

  it('tells a pre-order’s customer the café moved the pickup, and that cancelling is free until then', () => {
    expect(
      templatesFor('order.pickup_moved').map((t) => [t.id, t.audience, t.push, t.while]),
    ).toEqual([
      ['preorder.pickup_moved', 'customer', true, ['PLACED', 'PREPARING']],
      ['preorder.pickup_moved_ready', 'customer', true, ['READY']],
    ]);
    expect(templateById('preorder.pickup_moved')?.render(order)).toEqual({
      title: 'A-017: pickup moved to 4:35 PM',
      body: "Campus Cafe moved your pre-order's pickup. You can cancel it for a full refund until then.",
      path: '/orders/o1',
    });
    // A ready order is never cancelled: it hears the new time without an offer it could not use.
    expect(templateById('preorder.pickup_moved_ready')?.render(order).body).not.toMatch(/cancel/i);
  });

  it('tells the store a run closed, with how many to make and when', () => {
    expect(handledEventTypes()).toContain(RUN_CLOSED_EVENT);
    expect(
      runClosedNotice(
        { name: 'Ramen night', orders: 34, pickupFrom: '2026-12-25T14:00:00.000Z' },
        { slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
      ),
    ).toEqual({
      title: 'Ramen night has closed',
      body: '34 orders to make for Fri, 7:30 PM. The prep list is on the board.',
      path: '/staff/campus-cafe',
    });
    expect(
      runClosedNotice(
        { name: 'Ramen night', orders: 1, pickupFrom: '2026-12-25T14:00:00.000Z' },
        { slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
      ).body,
    ).toMatch(/^1 order to make/);
  });

  it('has nothing for events nobody is told about', () => {
    expect(templatesFor('order.preparing')).toEqual([]);
    expect(templatesFor('order.checkout_started')).toEqual([]);
  });
});

describe('the web-push adapter', () => {
  let sender: PushSender;
  // Loaded with the adapter: the reloaded adapter throws its own copy of the class.
  let ReloadedIntegrationError: typeof IntegrationError;
  beforeAll(async () => {
    // The setup file has already loaded the real adapter; load it again under this file's mock of web-push.
    vi.resetModules();
    const { webPushSender } = await import('../../src/integrations/push/webpush.js');
    ({ IntegrationError: ReloadedIntegrationError } = await import('../../src/utils/errors.js'));
    sender = webPushSender({
      subject: 'mailto:ops@example.com',
      publicKey: 'public',
      privateKey: 'private',
    });
  });
  const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'k', auth: 'a' };
  const message = {
    id: '0b6a1f8e-3c2d-4e5f-8a9b-0c1d2e3f4a5b',
    title: 'T',
    body: 'B',
    path: '/orders',
  };
  const answer = (statusCode: number) =>
    send.mockRejectedValue(
      new WebPushError('Received unexpected response code', statusCode, {}, '', target.endpoint),
    );

  afterEach(() => send.mockReset());

  it('sends the message with its Topic, the TTL it is given and a timeout', async () => {
    send.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    expect(await sender.send(target, message, 123)).toBe('sent');
    const [, payload, options] = send.mock.calls[0] ?? [];
    expect(JSON.parse(String(payload))).toEqual(message);
    expect(options).toMatchObject({
      topic: '0b6a1f8e3c2d4e5f8a9b0c1d2e3f4a5b',
      TTL: 123,
      timeout: 10_000,
    });
  });

  it.each([404, 410])('reads %i as gone', async (status) => {
    answer(status);
    expect(await sender.send(target, message, 600)).toBe('gone');
  });

  it.each([
    [429, true],
    [503, true],
    // 401/403 mean our VAPID keys or subject are wrong, for every device: dead-lettered loudly, never revoked.
    [400, false],
    [401, false],
    [403, false],
    [413, false],
    // A redirect is not followed (web-push sends with one https.request): it fails like any other non-2xx.
    [301, false],
  ])(
    'reads %i as a failure, retryable: %s, without the endpoint in the error',
    async (status, retryable) => {
      answer(status);
      const err = await sender.send(target, message, 600).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ReloadedIntegrationError);
      expect((err as IntegrationError).retryable).toBe(retryable);
      expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain(
        'fcm.googleapis.com',
      );
    },
  );

  it('retries a network failure or a timeout', async () => {
    send.mockRejectedValue(new Error('Socket timeout'));
    const err = await sender.send(target, message, 600).catch((e: unknown) => e);
    expect((err as IntegrationError).retryable).toBe(true);
  });

  it('never calls an endpoint off the allowlist, even one already stored', async () => {
    const err = await sender
      .send({ ...target, endpoint: 'https://10.0.0.5/x' }, message, 600)
      .catch((e: unknown) => e);
    expect((err as IntegrationError).retryable).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the refund template (P5 PR 11)', () => {
  const order = {
    id: 'o1',
    orderNumber: 7,
    pickupToken: '042',
    storeName: 'Campus Cafe',
    estimatedReadyAt: '2026-12-19T11:05:00.000Z',
    timezone: 'Asia/Kolkata',
    preorder: false,
    storeSlug: 'campus-cafe',
  };
  const [template] = templatesFor('refund.processed');

  it('is pushed to the customer and is news in any status', () => {
    expect(template).toMatchObject({ id: 'refund.processed', audience: 'customer', push: true });
    expect(
      quietReason(template!, {
        occurredAt: new Date().toISOString(),
        status: 'COLLECTED',
        now: Date.now(),
      }),
    ).toBeNull();
  });

  // A partial refund (a cancellation fee) need not be whole rupees: the copy says so instead of failing the job.
  it.each([
    [20000, '₹200 refunded'],
    [1250, '₹12.50 refunded'],
    [5, '₹0.05 refunded'],
  ])('says %i paise as %s, never a fixed time', (refundPaise, title) => {
    const content = template!.render({ ...order, refundPaise });
    expect(content.title).toBe(title);
    expect(content.body).toContain('042');
    expect(content.body).not.toMatch(/\bwithin \d+ (minutes|hours)\b/);
    expect(content.path).toBe('/orders/o1');
  });
});
