import { expect, test, type Page } from '@playwright/test';
import type { Order } from '../src/types/api';
import { mockApi, signIn, store, watchConsole } from './fixtures';

// P5.5 on mocked answers: the board's "To accept" lane (a chip on a phone) and the order page while the store decides.
const now = new Date().toISOString();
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
  acceptanceDeadline: new Date(Date.now() + 5 * 60_000).toISOString(),
  statusReason: null,
  payment: null,
  refunds: [],
  pickup: { token: 'A-017', code: null, qrPayload: null },
  createdAt: now,
  updatedAt: now,
  store: { id: store.id, name: store.name, slug: store.slug },
  items: [
    {
      id: 'l1',
      menuItemId: 'i1',
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
    },
  ],
};

/** The board with one order waiting for the store; returns the bodies the accept and reject routes received. */
async function board(page: Page) {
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
  await expect(page.getByRole('timer')).toContainText(/Answer within 4:5\d|5:00/);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start Preparing' })).toBeVisible();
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
  await sheet.getByLabel(/Note for the customer/).fill('Back in ten minutes');
  await sheet.getByRole('button', { name: 'Reject and refund' }).click();
  await expect(sheet).toBeHidden();
  expect(calls.reject).toEqual([{ reason: 'TOO_BUSY', note: 'Back in ten minutes' }]);
  await expect(page.getByText('Rejected').first()).toBeVisible();
});

// The rejection puts the order's units back, so "sold out" must land after it: marking first would be undone.
test('out of stock: the items are marked sold out only after the rejection went through', async ({
  page,
}) => {
  const order: string[] = [];
  await board(page);
  page.on('request', (req) => {
    const url = req.url();
    if (url.endsWith('/orders/o1/reject')) order.push('reject');
    if (url.endsWith('/menu-items/i1/stock') && req.method() === 'PATCH') order.push('stock');
  });
  await page.route('**/api/stores/s1/menu-items/i1/stock', (route) =>
    route.fulfill({ json: { stockQuantity: 0 } }),
  );
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Reject this order?' });
  await expect(sheet.getByLabel('Also mark these items sold out')).toBeHidden();
  await sheet.getByLabel('Out of stock').check();
  await sheet.getByLabel('Also mark these items sold out').check();
  await sheet.getByRole('button', { name: 'Reject and refund' }).click();
  await expect.poll(() => order).toEqual(['reject', 'stock']);
});

test('the customer waits with a countdown, then reads why it was rejected', async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'AWAITING_ACCEPTANCE');
  let mine: Order = awaiting;
  await page.route('**/api/orders/o1', (route) => route.fulfill({ json: { order: mine } }));
  await page.goto('/orders/o1');
  await expect(
    page.getByText(/Waiting for .* to confirm \((4:5\d|5:00) left\).*full refund automatically/),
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
