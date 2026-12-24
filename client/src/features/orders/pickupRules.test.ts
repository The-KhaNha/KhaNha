import { describe, expect, it } from 'vitest';
import {
  cleanCodeInput,
  codeFromScan,
  codeInPairs,
  collectByLine,
  customerCopyFor,
  offersLateCancel,
  pickupWindowLine,
  refundLine,
  formatCountdown,
  secondsLeft,
  describeRefund,
  isCompleteCode,
  orderNumberRef,
  orderTitle,
  pickupHeadline,
} from './pickupRules';
import { STATUS_META } from './orderStatus';

const withToken = { orderNumber: 17, pickup: { token: 'A-017', code: null, qrPayload: null } };
const old = { orderNumber: 17, pickup: null };

describe('pickupRules', () => {
  it('headlines the token, and keeps the order number for an order placed before tokens', () => {
    expect(pickupHeadline(withToken)).toBe('A-017');
    expect(orderNumberRef(withToken)).toBe('Order #17');
    expect(orderTitle(withToken)).toBe('A-017');
    expect(pickupHeadline(old)).toBe('#17');
    expect(orderNumberRef(old)).toBeNull();
    expect(orderTitle(old)).toBe('Order #17');
  });

  it('spaces the code in pairs', () => {
    expect(codeInPairs('123456')).toBe('12 34 56');
  });

  it('accepts six digits with or without spaces and nothing else', () => {
    expect(isCompleteCode('123456')).toBe(true);
    expect(isCompleteCode('12 34 56')).toBe(true);
    expect(isCompleteCode('12345')).toBe(false);
    expect(isCompleteCode('12345a')).toBe(false);
    expect(cleanCodeInput('12 34-56 78')).toBe('123456');
  });

  it('reads the code out of our QR and ignores any other', () => {
    expect(codeFromScan('fp1:3f2a-9b:123456')).toEqual({
      payload: 'fp1:3f2a-9b:123456',
      code: '123456',
    });
    expect(codeFromScan('https://example.com')).toBeNull();
    expect(codeFromScan('fp1:abc:12345')).toBeNull();
  });
});

describe('a cancelled order that was paid', () => {
  const refund = {
    amountPaise: 12000,
    state: 'PROCESSED' as const,
    reason: 'CUSTOMER_CANCELLED' as const,
    reference: 'rf_1',
    requestedAt: '2026-12-20T10:00:00.000Z',
    processedAt: '2026-12-20T10:01:00.000Z',
  };

  it('says the money goes back, never that nothing was charged', () => {
    const copy = customerCopyFor({ status: 'CANCELLED', refunds: [refund] });
    expect(copy).toMatch(/goes back to the account you paid from/);
    expect(copy).not.toMatch(/weren't charged/);
  });

  it('keeps the old copy for a cancelled order with no refund, and the status copy for any other', () => {
    expect(customerCopyFor({ status: 'CANCELLED', refunds: [] })).toBe(
      STATUS_META.CANCELLED.customerCopy,
    );
    expect(customerCopyFor({ status: 'READY', refunds: [] })).toBe(STATUS_META.READY.customerCopy);
  });

  it.each([
    ['REQUESTED', 'Refund started'],
    ['PROCESSING', 'Refund on its way'],
    ['PROCESSED', 'Refunded'],
    ['MANUAL_REVIEW', 'Refund being checked'],
  ] as const)('reads a %s refund as "%s" with its amount in rupees', (state, label) => {
    expect(describeRefund({ ...refund, state })).toBe(`${label} · ₹120`);
  });
});

describe('countdown', () => {
  it('formats m:ss and never goes below 0:00', () => {
    expect(formatCountdown(151)).toBe('2:31');
    expect(formatCountdown(5)).toBe('0:05');
    expect(secondsLeft('2026-12-20T10:00:00Z', Date.parse('2026-12-20T10:00:09Z'))).toBe(0);
    expect(secondsLeft('2026-12-20T10:02:31Z', Date.parse('2026-12-20T10:00:00Z'))).toBe(151);
  });
});

describe('a cancel by the store', () => {
  it.each([
    ['OUT_OF_STOCK', 'Out of stock'],
    ['TOO_BUSY', 'Too busy right now'],
    ['CLOSING', 'Closing soon'],
    ['OTHER', "Couldn't be made"],
  ] as const)('says why (%s), with the refund when there is one', (statusReason, words) => {
    expect(customerCopyFor({ status: 'CANCELLED', refunds: [], statusReason })).toBe(
      `${words}. The café cancelled this order.`,
    );
    const refunds = [{ state: 'PROCESSED' }] as never;
    expect(customerCopyFor({ status: 'CANCELLED', refunds, statusReason })).toBe(
      `${words}. The café cancelled this order. You'll get a full refund to the account you paid from.`,
    );
  });

  it("keeps the old copy for the customer's own cancel", () => {
    expect(
      customerCopyFor({ status: 'CANCELLED', refunds: [], statusReason: 'CUSTOMER_CANCELLED' }),
    ).toBe(STATUS_META.CANCELLED.customerCopy);
  });
});

describe('refundLine', () => {
  it('states the amount, in whole rupees when it is, to the paisa when not', () => {
    expect(refundLine(19500)).toBe("You'll get ₹195 back");
    expect(refundLine(15650)).toBe("You'll get ₹156.50 back");
    expect(refundLine(0)).toBe('Nothing comes back');
  });
});

describe('late and not collected (P5.9)', () => {
  const iso = '2026-12-21T08:15:00.000Z';
  // The device's own zone: the expected clock is read off the local Date, not hard-coded to one zone.
  const localClock = () => {
    const d = new Date(iso);
    const h = d.getHours() % 12 || 12;
    return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  };

  it('says "Collect by" in the device zone while READY, and nothing otherwise', () => {
    expect(collectByLine({ status: 'READY', pickupDeadline: iso })).toBe(
      `Collect by ${localClock()}`,
    );
    expect(collectByLine({ status: 'READY', pickupDeadline: null })).toBeNull();
    expect(collectByLine({ status: 'COLLECTED', pickupDeadline: iso })).toBeNull();
  });

  it('offers the late cancel only after a breach, while PLACED or PREPARING, and while the server offers a cancel', () => {
    const cancel = { until: null };
    const breached = '2026-12-21T08:00:00.000Z';
    expect(offersLateCancel({ status: 'PLACED', slaBreachedAt: breached, cancel })).toBe(true);
    expect(offersLateCancel({ status: 'PREPARING', slaBreachedAt: breached, cancel })).toBe(true);
    expect(offersLateCancel({ status: 'PLACED', slaBreachedAt: null, cancel })).toBe(false);
    expect(offersLateCancel({ status: 'READY', slaBreachedAt: breached, cancel })).toBe(false);
    expect(offersLateCancel({ status: 'PLACED', slaBreachedAt: breached, cancel: null })).toBe(
      false,
    );
  });

  it.each(['PAID', 'PARTIALLY_REFUNDED'] as const)(
    'tells an expired order paid online (%s) that the café was paid',
    (state) => {
      expect(
        customerCopyFor({ status: 'EXPIRED', refunds: [], payment: { state, provider: 'fake' } }),
      ).toBe("Not collected. The café has been paid; if you're on your way, talk to them.");
    },
  );

  it('never tells an expired counter order (no paid payment) that the café was paid', () => {
    for (const payment of [null, { state: 'FAILED' as const, provider: 'fake' }])
      expect(customerCopyFor({ status: 'EXPIRED', refunds: [], payment })).toBe(
        "Not collected. If you're on your way, talk to the café.",
      );
  });

  it('words the checkout promise', () => {
    expect(pickupWindowLine(30)).toBe('Collect within 30 minutes of it being ready');
    expect(pickupWindowLine(1)).toBe('Collect within 1 minute of it being ready');
  });
});
