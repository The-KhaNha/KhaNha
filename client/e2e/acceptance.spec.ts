import { expect, test, type Page } from '@playwright/test';
import type { Order } from '../src/types/api';
import { mockApi, signIn, store, watchConsole } from './fixtures';

// P5.5 on mocked answers: the board's "To accept" lane (a chip on a phone) and the order page while the store decides.
const now = new Date().toISOString();
// The browser clock is frozen here and the deadline is fixed against it, so the countdown reads exactly 5:00
// however long earlier tests or the run took.
const clockNow = new Date('2030-01-01T10:00:00.000Z');
const awaiting: Order = {
  id: 'o1',
  orderNumber: 1042,
  status: 'AWAITING_ACCEPTANCE',
  paymentStatus: 'PAID',
  total: 240,
  customerName: 'Anishka',
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  preorder: null,
  acceptanceDeadline: new Date(clockNow.getTime() + 5 * 60_000).toISOString(),
  promisedReadyAt: null,
  slaBreachedAt: null,
  readyAt: null,
  pickupDeadline: null,
  statusReason: null,
  payment: null,
  refunds: [],
  pickup: { token: 'A-017', code: null, qrPayload: null },
  createdAt: now,
  updatedAt: now,
  store: { id: store.id, name: store.name, slug: store.slug, timezone: store.timezone },
  items: [
    {
      id: 'l1',
      menuItemId: 'i1',
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
      note: null,
    },
  ],
};

/** The board with one order waiting for the store; returns the bodies the accept and reject routes received. */
async function board(page: Page) {
  await page.clock.setFixedTime(clockNow);
  await mockApi(page);
  await signIn(page, 'STAFF', 'PLACED');
  await page.route('**/api/stores/s1/orders', (route) =>
    route.fulfill({ json: { orders: [awaiting] } }),
  );
  const calls: { accept: number; reject: unknown[] } = { accept: 0, reject: [] };
  await page.route('**/api/stores/s1/orders/o1/accept', (route) => {
    calls.accept += 1;
    return route.fulfill({
      json: { order: { ...awaiting, status: 'PLACED', acceptanceDeadline: null } },
    });
  });
  await page.route('**/api/stores/s1/orders/o1/reject', (route) => {
    calls.reject.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        order: {
          ...awaiting,
          status: 'REJECTED',
          acceptanceDeadline: null,
          promisedReadyAt: null,
          slaBreachedAt: null,
          readyAt: null,
          pickupDeadline: null,
          statusReason: 'TOO_BUSY',
        },
      },
    });
  });
  await page.goto('/staff/cafe');
  await expect(page.getByText('A-017')).toBeVisible();
  return calls;
}

test('accepting moves the card out of To accept', async ({ page }) => {
  const problems = watchConsole(page);
  const calls = await board(page);
  await expect(page.getByRole('button', { name: /^To accept/ })).toContainText('1');
  await expect(page.getByRole('timer')).toContainText(/Answer within 5:00/);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  await expect(page.getByRole('timer')).toBeHidden();
  await expect(page.getByRole('button', { name: /^To accept/ })).toBeHidden();
  expect(calls.accept).toBe(1);
  expect(problems).toEqual([]);
});

test('rejecting sends the reason and the note, and the order shows rejected', async ({ page }) => {
  const calls = await board(page);
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reject this order?' });
  await expect(sheet.getByRole('button', { name: 'Reject and refund' })).toBeDisabled();
  await sheet.getByLabel('Too busy right now').check();
  await sheet.getByLabel(/Note for the café's records/).fill('Back in ten minutes');
  await sheet.getByRole('button', { name: 'Reject and refund' }).click();
  await expect(sheet).toBeHidden();
  expect(calls.reject).toEqual([{ reason: 'TOO_BUSY', note: 'Back in ten minutes' }]);
  await expect(page.getByText('Rejected').first()).toBeVisible();
});

// The rejection puts the order's units back, so "sold out" must land after it: marking first would be undone.
async function rejectOutOfStock(page: Page) {
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reject this order?' });
  await expect(sheet.getByLabel('Also mark these items sold out')).toBeHidden();
  await sheet.getByLabel('Out of stock').check();
  await sheet.getByLabel('Also mark these items sold out').check();
  await sheet.getByRole('button', { name: 'Reject and refund' }).click();
}

test('out of stock: nothing is marked sold out until the rejection has been answered', async ({
  page,
}) => {
  await board(page);
  let stockCalls = 0;
  let answerReject: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    answerReject = resolve;
  });
  await page.route('**/api/stores/s1/orders/o1/reject', async (route) => {
    await held;
    await route.fulfill({
      json: { order: { ...awaiting, status: 'REJECTED', statusReason: 'OUT_OF_STOCK' } },
    });
  });
  await page.route('**/api/stores/s1/menu-items/i1/stock', (route) => {
    stockCalls += 1;
    return route.fulfill({ json: { stockQuantity: 0 } });
  });
  await rejectOutOfStock(page);
  await page.waitForTimeout(500);
  expect(stockCalls).toBe(0);
  answerReject();
  await expect.poll(() => stockCalls).toBe(1);
});

test('out of stock: a failed rejection never marks the items sold out', async ({ page }) => {
  await board(page);
  let stockCalls = 0;
  let rejectCalls = 0;
  await page.route('**/api/stores/s1/orders/o1/reject', (route) => {
    rejectCalls += 1;
    return route.fulfill({
      status: 500,
      json: { error: { code: 'INTERNAL', message: 'Something went wrong' } },
    });
  });
  await page.route('**/api/stores/s1/menu-items/i1/stock', (route) => {
    stockCalls += 1;
    return route.fulfill({ json: { stockQuantity: 0 } });
  });
  await rejectOutOfStock(page);
  await expect.poll(() => rejectCalls).toBe(1);
  await page.waitForTimeout(500);
  expect(stockCalls).toBe(0);
});

test('the customer waits with a countdown, then reads why it was rejected', async ({ page }) => {
  await page.clock.setFixedTime(clockNow);
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'AWAITING_ACCEPTANCE');
  let mine: Order = awaiting;
  await page.route('**/api/orders/o1', (route) => route.fulfill({ json: { order: mine } }));
  await page.goto('/orders/o1');
  await expect(
    page.getByText(/Waiting for .* to confirm \(5:00 left\).*full refund automatically/),
  ).toBeVisible();
  mine = {
    ...awaiting,
    status: 'REJECTED',
    statusReason: 'OUT_OF_STOCK',
    acceptanceDeadline: null,
  };
  await page.reload();
  await expect(page.getByText(/Out of stock\. You'll get a full refund/)).toBeVisible();
});
