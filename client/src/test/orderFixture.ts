import type { Order } from '../types/api';

const now = '2026-12-02T10:00:00.000Z';

/** An order as the API serves it, with a pickup token; override what a test is about. */
export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    orderNumber: 17,
    status: 'READY',
    paymentStatus: 'PAID',
    total: 240,
    customerName: 'Anishka',
    hasPhone: true,
    note: null,
    estimatedReadyAt: now,
    holdExpiresAt: null,
    acceptanceDeadline: null,
    promisedReadyAt: null,
    slaBreachedAt: null,
    readyAt: null,
    pickupDeadline: null,
    statusReason: null,
    refunds: [],
    payment: null,
    pickup: { token: 'A-017', code: null, qrPayload: null },
    createdAt: now,
    updatedAt: now,
    store: { id: 's1', name: 'Campus Cafe', slug: 'campus-cafe', timezone: 'Asia/Kolkata' },
    items: [
      {
        note: null,
        id: 'l1',
        menuItemId: 'i1',
        name: 'Cold Coffee',
        unitPrice: 120,
        quantity: 2,
        lineTotal: 240,
      },
    ],
    preorder: null,
    ...overrides,
  };
}
