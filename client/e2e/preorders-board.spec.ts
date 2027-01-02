import { expect, test } from '@playwright/test';
import type { Order, StoreRun } from '../src/types/api';
import { config, mockApi, noHorizontalOverflow, signIn, store, watchConsole } from './fixtures';

// P7-B.5 on mocked answers: the board's Pre-orders lane before the cutoff, the prep list and the batch after it.
const pickupFrom = '2030-01-01T14:00:00.000Z';
const run: StoreRun = {
  id: 'r1',
  windowId: 'w1',
  name: 'Ramen night',
  pickupOn: '2030-01-01',
  cutoffAt: '2030-01-01T10:00:00.000Z',
  pickupFrom,
  pickupUntil: '2030-01-01T15:00:00.000Z',
  closed: false,
  orders: { total: 1, placed: 0, preparing: 1, ready: 0 },
};
const now = new Date().toISOString();
const order: Order = {
  id: 'o1',
  orderNumber: 1042,
  status: 'PREPARING',
  paymentStatus: 'PAID',
  total: 240,
  customerName: 'Anishka',
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  acceptanceDeadline: null,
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
      name: 'Shoyu ramen',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
      note: null,
    },
  ],
  preorder: { runId: run.id, name: run.name, pickupFrom, pickupUntil: run.pickupUntil },
};

test('a pre-order waits in its lane until the cutoff, then the batch is marked ready', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const problems = watchConsole(page);
  await mockApi(page);
  await signIn(page, 'STAFF');
  let closed = false;
  let status: Order['status'] = 'PREPARING';
  const moves: unknown[] = [];
  await page.route('**/api/stores/s1/features', (route) =>
    route.fulfill({ json: { features: { ...config.features, order_windows: true } } }),
  );
  await page.route('**/api/stores/s1/orders', (route) =>
    route.fulfill({ json: { orders: [{ ...order, status }] } }),
  );
  await page.route('**/api/stores/s1/order-window-runs', (route) =>
    route.fulfill({
      json: {
        runs: [
          {
            ...run,
            closed,
            orders: {
              total: 1,
              placed: 0,
              preparing: status === 'PREPARING' ? 1 : 0,
              ready: status === 'READY' ? 1 : 0,
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/stores/s1/order-window-runs/r1/prep-list', (route) =>
    route.fulfill({
      json: {
        prepList: {
          runId: 'r1',
          orders: 1,
          items: [
            { menuItemId: 'i1', name: 'Shoyu ramen', quantity: 2, options: [], notes: ['no nori'] },
          ],
        },
      },
    }),
  );
  await page.route('**/api/stores/s1/order-window-runs/r1/transition', (route) => {
    moves.push(route.request().postDataJSON());
    status = 'READY';
    return route.fulfill({ json: { moved: 1 } });
  });

  await page.goto('/staff/cafe');
  const lane = page.getByRole('button', { name: /Ramen night · .*1 order so far/ });
  await expect(lane).toBeVisible();
  await expect(page.getByText('A-017')).toBeHidden();
  await lane.click();
  await expect(page.getByText('A-017')).toBeVisible();

  closed = true;
  await page.reload();
  await expect(page.getByText('no nori', { exact: false })).toBeVisible();
  await expect(page.getByText('A-017')).toBeVisible();
  await page.getByRole('button', { name: 'Batch ready' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Batch ready' }).click();
  await expect(page.getByText(/1 in the batch: .*1 ready/)).toBeVisible();
  expect(moves).toEqual([{ status: 'READY' }]);
  await noHorizontalOverflow(page);

  // The paper gets the list alone.
  await page.evaluate(() => (window.print = () => {}));
  await page.getByRole('button', { name: 'Print prep list' }).click();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#root')).toBeHidden();
  await expect(page.locator('[data-print-only]')).toBeVisible();
  expect(problems).toEqual([]);
});
