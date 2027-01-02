import { expect, test, type Page } from '@playwright/test';
import type { Order } from '../src/types/api';
import {
  apiError,
  config,
  mockApi,
  noHorizontalOverflow,
  signIn,
  store,
  watchConsole,
} from './fixtures';

// P6.2 on mocked answers: the customer's pickup card, the staff check at the counter, and the counter screen.
const now = new Date().toISOString();
const readyOrder: Order = {
  id: 'o1',
  orderNumber: 1042,
  status: 'READY',
  paymentStatus: 'PAID',
  total: 240,
  customerName: 'Anishka',
  hasPhone: false,
  note: null,
  estimatedReadyAt: now,
  holdExpiresAt: null,
  preorder: null,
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
      name: 'Cold Coffee',
      unitPrice: 120,
      quantity: 2,
      lineTotal: 240,
      note: null,
    },
  ],
};

test('the customer sees the pickup card when the order is ready', async ({ page }) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'READY');
  const mine: Order = {
    ...readyOrder,
    pickup: { token: 'A-017', code: '123456', qrPayload: 'fp1:o1:123456' },
  };
  await page.route('**/api/orders/o1', (route) => route.fulfill({ json: { order: mine } }));

  await page.goto('/orders/o1');
  await expect(page.getByRole('heading', { name: 'Your order is ready!' })).toBeVisible();
  const card = page.getByLabel('Pickup code');
  await expect(card.getByText('A-017')).toBeVisible();
  await expect(card.getByText('12 34 56')).toBeVisible();
  await expect(card.getByRole('img', { name: /QR code/i })).toBeVisible();
  await noHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('a QR chunk that fails to load leaves the token and the six digits on screen', async ({
  page,
}) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'READY');
  const mine: Order = {
    ...readyOrder,
    pickup: { token: 'A-017', code: '123456', qrPayload: 'fp1:o1:123456' },
  };
  await page.route('**/api/orders/o1', (route) => route.fulfill({ json: { order: mine } }));
  // A flaky network drops the encoder's chunk (the dev server serves it as its source module).
  await page.route(/QrCode/, (route) => route.abort());

  await page.goto('/orders/o1');
  const card = page.getByLabel('Pickup code');
  await expect(card.getByText('A-017')).toBeVisible();
  await expect(card.getByText('12 34 56')).toBeVisible();
  await expect(page.getByText(/didn.t load/i)).toHaveCount(0);
});

/** The staff board with the code check on for the store: one READY order, and the verify and collect answers. */
async function staffBoard(page: Page) {
  await mockApi(page);
  await signIn(page, 'STAFF', 'READY');
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, pickup_qr: true } } }),
  );
  // The store-aware reading the board uses (a flag limited to some stores is on for this one).
  await page.route('**/api/stores/s1/features', (route) =>
    route.fulfill({ json: { features: { ...config.features, pickup_qr: true } } }),
  );
  const collected: unknown[] = [];
  await page.route('**/api/stores/s1/orders', (route) =>
    route.fulfill({ json: { orders: [readyOrder] } }),
  );
  await page.route('**/api/stores/s1/orders/verify-pickup', (route) => {
    const { code } = route.request().postDataJSON() as { code: string };
    return code === '123456'
      ? route.fulfill({ json: { orders: [readyOrder] } })
      : route.fulfill({
          status: 400,
          json: apiError('PICKUP_CODE_INVALID', 'That code does not match an order.'),
        });
  });
  await page.route('**/api/stores/s1/orders/o1/collect', (route) => {
    collected.push(route.request().postDataJSON());
    return route.fulfill({ json: { order: { ...readyOrder, status: 'COLLECTED' } } });
  });
  await page.goto('/staff/cafe');
  await expect(page.getByText('A-017')).toBeVisible();
  return collected;
}

test('staff type the code at the counter and hand the order over', async ({ page }) => {
  const collected = await staffBoard(page);
  await page.getByRole('button', { name: 'Hand over' }).click();
  const sheet = page.getByRole('dialog', { name: 'Check the pickup code' });
  await sheet.getByLabel(/6-digit code/i).fill('123456');
  await sheet.getByRole('button', { name: 'Check code' }).click();
  await expect(sheet.getByText('Anishka')).toBeVisible();
  await sheet.getByRole('button', { name: 'Hand over' }).click();
  await expect(sheet).toBeHidden();
  expect(collected).toEqual([{ method: 'CODE', code: '123456' }]);
  await expect(page.getByText('Collected').first()).toBeVisible();
});

test('a wrong code is refused and nothing is collected', async ({ page }) => {
  const collected = await staffBoard(page);
  await page.getByRole('button', { name: 'Hand over' }).click();
  const sheet = page.getByRole('dialog', { name: 'Check the pickup code' });
  await sheet.getByLabel(/6-digit code/i).fill('999999');
  await sheet.getByRole('button', { name: 'Check code' }).click();
  await expect(sheet.getByText(/No order matches that code/)).toBeVisible();
  expect(collected).toEqual([]);
});

test('a pickup-check chunk that fails to load leaves the board and its tickets on screen', async ({
  page,
}) => {
  await staffBoard(page);
  await page.route(/VerifyPickup/, (route) => route.abort());
  await page.getByRole('button', { name: 'Hand over' }).click();
  const bar = page.getByRole('alert');
  await expect(bar).toContainText("This didn't load");
  await expect(page.getByText('A-017')).toBeVisible();
  await bar.getByRole('button', { name: 'Close' }).click();
  await expect(bar).toBeHidden();
  await expect(page.getByText('A-017')).toBeVisible();
});

test.describe('the counter screen', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('shows the READY tokens large at 1280px, and only tokens', async ({ page }) => {
    const problems = watchConsole(page);
    await mockApi(page);
    await page.route('**/api/stores/cafe/display', (route) =>
      route.fulfill({ json: { display: { storeName: 'Campus Cafe', ready: ['A-017', 'A-019'] } } }),
    );
    await page.goto('/display/cafe');
    await expect(page.getByRole('main').getByText('Now serving')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Campus Cafe' })).toBeVisible();
    const token = page.getByText('A-017');
    await expect(token).toBeVisible();
    await expect(page.getByText('A-019')).toBeVisible();
    expect((await token.boundingBox())!.height).toBeGreaterThan(100);
    // No shell: no bottom navigation on the wall.
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await noHorizontalOverflow(page);
    expect(problems).toEqual([]);
  });
});

for (const width of [360, 640, 1024, 1280, 1920]) {
  test.describe(`the counter screen at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('keeps the longest token on one line inside its tile', async ({ page }) => {
      await mockApi(page);
      await page.route('**/api/stores/cafe/display', (route) =>
        route.fulfill({
          json: { display: { storeName: 'Campus Cafe', ready: ['ABC-1234', 'A-001'] } },
        }),
      );
      await page.goto('/display/cafe');
      const token = page.getByText('ABC-1234');
      await expect(token).toBeVisible();
      // One line box, and nothing past the tile's edge.
      const fits = await token.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return { lines: range.getClientRects().length, spills: el.scrollWidth > el.clientWidth };
      });
      expect(fits).toEqual({ lines: 1, spills: false });
      await noHorizontalOverflow(page);
    });
  });
}
