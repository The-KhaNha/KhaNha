import { expect, test, type Page } from '@playwright/test';
import { apiError, mockApi, seedCart, signIn } from './fixtures';

// Checkout v2 (P5 PR 12) on mocked answers: Pay leaves for the payment page with the cart kept, the order page asks
// the server to confirm on the way back, and a payment that did not go through comes back to a whole cart. The
// fixture's payment page is the order page itself (signIn in fixtures.ts), as if the provider sent the browser back.

test.beforeEach(async ({ page }) => mockApi(page));

// A pickup phone is required at checkout (P15); this customer has one on file, so Pay is ready at once.
const WITH_PHONE = { phone: '9876543210' };

const cartLines = async (page: Page) =>
  page.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('khanha_cart') ?? '{}') as { state?: { lines?: unknown[] } })
        .state?.lines ?? [],
  );

async function pay(page: Page) {
  await page.goto('/checkout');
  await page.getByRole('button', { name: /^Pay · / }).click();
  await expect(page).toHaveURL(/\/orders\/o1$/);
}

test('a payment not completed offers Try again, which pays the same checkout and places the order', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER', 'PLACED', WITH_PHONE);
  await seedCart(page);
  let confirms = 0;
  const sessions: string[] = [];
  await page.route('**/api/orders/o1/payment/confirm', (route) => {
    confirms += 1;
    // The first return finds the provider unpaid; after Try again, it is paid (the fixture's own answer).
    if (confirms === 1)
      return route.fulfill({
        status: 409,
        json: apiError('PAYMENT_NOT_COMPLETED', 'Your payment has not gone through yet.'),
      });
    return route.fallback();
  });
  await page.route('**/api/orders/o1/payment/session', (route) => {
    sessions.push(route.request().method());
    return route.fulfill({
      json: {
        order: { id: 'o1' },
        payment: {
          provider: 'fake',
          session: { mode: 'redirect', url: '/orders/o1?again=1' },
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      },
    });
  });

  await pay(page);
  await expect(page.getByText('Payment not completed')).toBeVisible();
  expect(await cartLines(page), 'the cart waits for a paid order').toHaveLength(1);

  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(/\/orders\/o1\?again=1$/);
  await expect(page.getByText('Payment not completed')).toHaveCount(0);
  await expect.poll(() => cartLines(page)).toEqual([]);
  expect(sessions).toEqual(['POST']);
  expect(confirms).toBe(2);
});

test('the confirming card holds the room of the card that replaces it, so nothing below it jumps', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER', 'PLACED', WITH_PHONE);
  await seedCart(page);
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/orders/o1/payment/confirm', async (route) => {
    await answered;
    await route.fulfill({
      status: 409,
      json: apiError('PAYMENT_NOT_COMPLETED', 'Your payment has not gone through yet.'),
    });
  });

  await pay(page);
  const confirming = page.getByText('Confirming your payment…').locator('..');
  await expect(confirming).toBeVisible();
  const before = (await confirming.boundingBox())!.height;
  answer();
  const notCompleted = page.getByRole('heading', { name: 'Payment not completed' }).locator('..');
  await expect(notCompleted).toBeVisible();
  const after = (await notCompleted.boundingBox())!.height;
  // At 360px (the project's viewport) the swap must not grow the card: the layout shift it caused was CLS 0.069.
  expect(after, `confirming ${before}px, then ${after}px`).toBeLessThanOrEqual(before + 1);
});

test('a hold that ran out goes back to a whole cart, and the next Pay is a new attempt', async ({
  page,
}) => {
  await signIn(page, 'CUSTOMER', 'PLACED', WITH_PHONE);
  await seedCart(page);
  await page.route('**/api/orders/o1/payment/confirm', (route) =>
    route.fulfill({
      status: 409,
      json: apiError('CHECKOUT_EXPIRED', 'This checkout has expired. Nothing was charged.'),
    }),
  );
  const keys: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/checkout')
      keys.push((request.postDataJSON() as { idempotencyKey: string }).idempotencyKey);
  });

  await pay(page);
  await expect(page.getByText('This checkout has expired.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to cart' }).click();
  await expect(page).toHaveURL(/\/cart$/);
  expect(await cartLines(page)).toHaveLength(1);

  await pay(page);
  expect(keys).toHaveLength(2);
  expect(keys[1], 'a checkout that can no longer be paid is never replayed').not.toBe(keys[0]);
});

test('a second tab, after the first lost its answer, sends the same key and lands on the one order', async ({
  page,
  context,
}) => {
  await signIn(page, 'CUSTOMER', 'PLACED', WITH_PHONE);
  await seedCart(page);
  const keys: string[] = [];
  // The first tab's answer never comes back.
  await page.route('**/api/checkout', (route) => {
    keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
    return new Promise<void>(() => {});
  });
  await page.goto('/checkout');
  await page.getByRole('button', { name: /^Pay · / }).click();
  await expect.poll(() => keys.length).toBe(1);

  const second = await context.newPage();
  await mockApi(second);
  await signIn(second, 'CUSTOMER', 'PLACED', WITH_PHONE);
  const secondKeys: string[] = [];
  second.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/checkout')
      secondKeys.push((request.postDataJSON() as { idempotencyKey: string }).idempotencyKey);
  });
  await pay(second);
  expect(secondKeys).toEqual(keys);
});
