// P7-B.5: the two request shapes that name a pre-order run: the board's batch move and checkout's windowRunId.
import { describe, expect, it } from 'vitest';
import { quoteSchema } from '../../src/schemas/order.schema';
import { transitionRunSchema } from '../../src/schemas/orderWindow.schema';

describe('transitionRunSchema', () => {
  it.each(['PREPARING', 'READY'])('takes %s', (status) => {
    expect(transitionRunSchema.safeParse({ status }).success).toBe(true);
  });

  it.each([
    ['nothing', {}],
    ['a lower-case status', { status: 'ready' }],
    ['COLLECTED', { status: 'COLLECTED' }],
    ['CANCELLED', { status: 'CANCELLED' }],
    ['an extra key', { status: 'READY', runId: 'x' }],
  ])('refuses %s', (_label, body) => {
    expect(transitionRunSchema.safeParse(body).success).toBe(false);
  });
});

describe('windowRunId on a quote', () => {
  const id = '6f9619ff-8b86-4d01-b42d-00cf4fc964ff';
  const body = (windowRunId: unknown) => ({
    storeId: id,
    items: [{ menuItemId: id, quantity: 1 }],
    windowRunId,
  });

  it('is optional, and lower-cased so it matches the stored id', () => {
    expect(quoteSchema.parse(body(undefined)).windowRunId).toBeUndefined();
    expect(quoteSchema.parse(body(id.toUpperCase())).windowRunId).toBe(id);
  });

  it.each(['', 'not-a-uuid', null, 7])('refuses %o', (value) => {
    expect(quoteSchema.safeParse(body(value)).success).toBe(false);
  });
});
