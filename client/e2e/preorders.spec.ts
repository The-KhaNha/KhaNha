import { expect, test, type Page } from '@playwright/test';
import type { MenuResponse, PreorderRun } from '../src/types/api';
import { STANDARD_POLICY } from '../src/test/fixtures';
import { menu, mockApi, signIn } from './fixtures';

// Pre-orders (P7-B.5) on mocked answers: an item sold for a pickup days away, and a cart that is for now or for one
// pickup, never both. The mixed cart is stopped in the browser: nothing reaches the server.

const DAY = 86_400_000;
const run = (runId: string, name: string, days: number): PreorderRun => ({
  runId,
  name,
  state: 'OPEN',
  opensAt: new Date(Date.now() - DAY).toISOString(),
  cutoffAt: new Date(Date.now() + days * DAY).toISOString(),
  pickupFrom: new Date(Date.now() + days * DAY + 3 * 3_600_000).toISOString(),
  pickupUntil: new Date(Date.now() + days * DAY + 4 * 3_600_000).toISOString(),
  ordersLeft: null,
  itemLeft: null,
  allowModifiers: false,
  allowNotes: false,
  price: 120,
  fixedChoices: [],
});
const RAMEN = run('r1', 'Ramen night', 3);

/** The fixture menu with Cold Coffee sold for `coffee` and Cheese Toast for `toast` (null: for now). */
function preorderMenu(coffee: PreorderRun | null, toast: PreorderRun | null): MenuResponse {
  const [coffeeCategory, toastCategory] = menu.categories;
  const coffeeItem = { ...coffeeCategory!.items[0]!, preorder: coffee && [coffee] };
  const toastItem = { ...toastCategory!.items[0]!, preorder: toast && [{ ...toast, price: 90 }] };
  return {
    ...menu,
    popular: [],
    categories: [
      { name: 'Coffee', items: [coffeeItem] },
      { name: 'Snacks', items: [toastItem] },
    ],
  };
}

/** The checkout calls the page made: quotes and placements, with their bodies. */
async function watchCheckout(page: Page, quoted: PreorderRun = RAMEN) {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/checkout**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    sent.push({ path, body });
    if (path.endsWith('/quote'))
      return route.fulfill({
        json: {
          quote: {
            total: 120,
            etaMinutes: { low: 12, high: 15 },
            cancellationPolicy: {
              ...STANDARD_POLICY,
              summary: 'Free to cancel until the cutoff. After that, no cancellation or refund.',
            },
            preorder: body.windowRunId
              ? {
                  runId: quoted.runId,
                  name: quoted.name,
                  pickupFrom: quoted.pickupFrom,
                  pickupUntil: quoted.pickupUntil,
                }
              : null,
          },
        },
      });
    return route.fallback();
  });
  return sent;
}

const cartState = (page: Page) =>
  page.evaluate(
    () =>
      (
        JSON.parse(localStorage.getItem('khanha_cart') ?? '{}') as {
          state?: { lines?: { menuItemId: string }[]; run?: { runId: string } | null };
        }
      ).state ?? {},
  );

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  await signIn(page, 'CUSTOMER', 'PLACED', { phone: '9876543210' });
});

test('orders a pre-order for its pickup: the menu names it, checkout shows the window and places it for the run', async ({
  page,
}) => {
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({ json: preorderMenu(RAMEN, null) }),
  );
  const sent = await watchCheckout(page);
  await page.goto('/s/cafe/menu');
  await expect(page.getByText('Order by').first()).toBeVisible();
  await page.getByRole('button', { name: 'Add Cold Coffee to cart' }).click();

  await page.goto('/checkout');
  await expect(page.getByText(/Ramen night: pickup/)).toBeVisible();
  await expect(page.getByText(/Free to cancel until the cutoff/)).toBeVisible();
  await page.getByRole('button', { name: /^Pay · / }).click();
  await expect(page).toHaveURL(/\/orders\/o1$/);
  const placed = sent.find((s) => s.path === '/api/checkout');
  expect(placed?.body).toMatchObject({ windowRunId: 'r1' });
});

test('a coffee for now and a pre-order never share a cart: it asks, and nothing reaches the server', async ({
  page,
}) => {
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({ json: preorderMenu(RAMEN, null) }),
  );
  const sent = await watchCheckout(page);
  await page.goto('/s/cafe/menu');
  await page.getByRole('button', { name: 'Add Cold Coffee to cart' }).click();
  await page.getByRole('button', { name: 'Add Cheese Toast to cart' }).click();

  await expect(page.getByRole('dialog')).toContainText('One pickup per cart');
  await page.getByRole('button', { name: 'Go to my cart' }).click();
  await expect(page).toHaveURL(/\/cart$/);
  expect(await cartState(page)).toMatchObject({
    lines: [{ menuItemId: 'i1' }],
    run: { runId: 'r1' },
  });
  expect(sent).toEqual([]);
});

test('two pre-orders are two orders: the second pickup replaces the cart only when asked', async ({
  page,
}) => {
  await page.route('**/api/stores/cafe/menu', (route) =>
    route.fulfill({ json: preorderMenu(RAMEN, run('r2', 'Pizza Saturday', 4)) }),
  );
  await page.goto('/s/cafe/menu');
  await page.getByRole('button', { name: 'Add Cold Coffee to cart' }).click();
  await page.getByRole('button', { name: 'Add Cheese Toast to cart' }).click();
  await page.getByRole('button', { name: 'Clear my cart and add this' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => cartState(page))
    .toMatchObject({ lines: [{ menuItemId: 'i2' }], run: { runId: 'r2' } });
});

test('at 200% text on a 360px phone, a whole pickup choice fits in the item sheet', async ({
  page,
}) => {
  await page.route('**/api/stores/cafe/menu', (route) => {
    const two = preorderMenu(RAMEN, null);
    const coffee = two.categories[0]!.items[0]!;
    coffee.preorder = [RAMEN, run('r2', 'Ramen night', 4)];
    return route.fulfill({ json: two });
  });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/s/cafe/menu');
  await expect(page.getByText('Order by').first()).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.getByRole('button', { name: 'Choose options for Cold Coffee' }).click();
  const choice = page.getByRole('dialog').getByRole('radio').first();
  await choice.scrollIntoViewIfNeeded();
  // The photo and the footer once took all but a 94px strip, shorter than one choice (/break, 26 December 2026).
  const fits = await choice.evaluate((input) => {
    const label = input.closest('label')!.getBoundingClientRect();
    let area = input.parentElement;
    while (area && getComputedStyle(area).overflowY !== 'auto') area = area.parentElement;
    const box = area!.getBoundingClientRect();
    return { choice: Math.round(label.height), area: Math.round(box.height) };
  });
  expect(
    fits.choice,
    `a pickup choice (${fits.choice}px) in a ${fits.area}px scroll area`,
  ).toBeLessThanOrEqual(fits.area);
});

// TODO 36: a phone in another zone shows the café's moments in the café's zone, as the server's own text ("Free to
// cancel until 11:00 pm") already is. 14:00 UTC is 7:30 PM in Kolkata and 6 or 7 AM in Los Angeles.
test.describe('on a phone set to another time zone', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('the menu and checkout show a pre-order pickup in the store’s time zone', async ({
    page,
  }) => {
    const pickup = new Date(Date.now() + 3 * DAY);
    pickup.setUTCHours(14, 0, 0, 0);
    const until = new Date(pickup.getTime() + 3_600_000);
    const ramen = { ...RAMEN, pickupFrom: pickup.toISOString(), pickupUntil: until.toISOString() };
    await page.route('**/api/stores/cafe/menu', (route) =>
      route.fulfill({ json: preorderMenu(ramen, null) }),
    );
    await watchCheckout(page, ramen);
    await page.goto('/s/cafe/menu');
    const note = page.getByText('Order by').first().locator('..');
    await expect(note).toContainText('7:30 PM');
    await expect(note).not.toContainText(/[67]:00 AM/);
    await page.getByRole('button', { name: 'Add Cold Coffee to cart' }).click();

    await page.goto('/checkout');
    const line = page.getByText(/Ramen night: pickup/);
    await expect(line).toContainText('7:30 PM');
    await expect(line).toContainText('8:30 PM');
  });
});
