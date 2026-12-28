// A whole order, by two people: the customer orders and pays, the store's staff take it to collected, the customer sees
// that. Outcomes are read from the API (status codes and JSON), never from text on screen. Run on a phone, on a desktop
// and on a slow connection (playwright.journeys.config.ts).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { boardSearch, orderAndPay, readOrder, storeClears, type JourneyOrder } from './orders';
import { STORE_SLUG, openSession, skipped, storeId, type Api } from './support';

/** Chrome's "Slow 4G" preset (bytes a second, milliseconds). */
const SLOW_4G = {
  offline: false,
  latency: 562,
  downloadThroughput: 180_000,
  uploadThroughput: 84_000,
};

/** Takes the ticket one step, or through the pickup-code check where the store asks for it; answers the new status. */
async function advance(
  page: Page,
  card: Locator,
  orderId: string,
  readCode: () => Promise<string>,
) {
  const moved = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new RegExp(`/api/stores/[^/]+/orders/${orderId}/(accept|start|ready|collect)$`).test(
        new URL(r.url()).pathname,
      ),
    // The collect step waits through the pickup-code dialog too, which takes longer than 30 s on slow 4G.
    { timeout: 90_000 },
  );
  moved.catch(() => {});
  await card.getByTestId('journey-advance-order').first().click();
  const codeInput = page.locator('input[autocomplete="one-time-code"]');
  const asked = await Promise.race([
    moved.then(() => false),
    codeInput.waitFor().then(
      () => true,
      () => false,
    ),
  ]);
  if (asked) {
    await codeInput.fill(await readCode());
    await page.locator('[role="dialog"] form button[type="submit"]').click();
    await page.getByTestId('journey-handover').click();
  }
  const response = await moved;
  expect(response.status(), `${response.url()}`).toBe(200);
  const { order } = (await response.json()) as { order: JourneyOrder };
  return order.status;
}

test('a customer orders, pays and collects; staff fulfil it', async ({ browser }) => {
  const slow = test.info().project.metadata.network === 'slow-4g';
  if (slow) test.setTimeout(420_000);
  const problems: string[] = [];
  const customer = await openSession(browser, 'CUSTOMER', problems);
  const staff = await openSession(browser, 'STAFF', problems);
  const { page, api } = customer;
  const store = await storeId(staff.api);
  if (slow) {
    const cdp = await customer.context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
  }
  let orderId = '';
  try {
    await test.step('the customer fills a cart, checks out and pays', () =>
      orderAndPay(page, api, (id) => (orderId = id)));

    await test.step('staff find the order and take it to collected', () =>
      staffFulfils(staff.page, staff.api, api, orderId));

    await test.step('the customer sees it collected', async () => {
      await page.reload();
      expect((await readOrder(api, orderId)).status).toBe('COLLECTED');
      await expect(page.getByTestId('journey-order-status')).toHaveAttribute(
        'data-status',
        'COLLECTED',
      );
    });

    await test.step('rates it, where ratings are on', async () => {
      // No screen for rating yet, so the API is called as the app's user.
      const { features } = await api.get<{ features: Record<string, boolean> }>('/config');
      if (!features.reviews) return skipped('reviews flag is off');
      const { status } = await api.post(`/orders/${orderId}/review`, { rating: 5 });
      expect([200, 201]).toContain(status);
    });

    expect(problems, 'CSP violations and page errors').toEqual([]);
  } finally {
    if (orderId) await storeClears(staff.api, store, orderId);
    await customer.context.close();
    await staff.context.close();
  }
});

async function staffFulfils(staff: Page, staffApi: Api, customerApi: Api, orderId: string) {
  const order = await readOrder(customerApi, orderId);
  // Signing in returns to the store switcher: its tile for the store is the board's link.
  await staff.locator(`a[href="/staff/${STORE_SLUG}"]`).first().click();
  // Narrows a busy board to this ticket (cards far down the list are not mounted until scrolled to).
  await staff.locator('input[type="search"]').fill(boardSearch(order));
  const card = staff.locator(`[data-testid="journey-board-order"][data-order-id="${order.id}"]`);
  await expect(card, 'the order never reached the board').toBeVisible({ timeout: 60_000 });

  let status = order.status;
  const seen: string[] = [];
  while (status !== 'COLLECTED' && seen.length < 4) {
    status = await advance(staff, card, order.id, async () => {
      const code = (await readOrder(customerApi, orderId)).pickup?.code;
      expect(code, 'the customer has no pickup code to show').toBeTruthy();
      return code!;
    });
    seen.push(status);
    // A collected card leaves the desktop board (its Done lane is closed): the API and the customer's page check that.
    if (status !== 'COLLECTED') await expect(card).toHaveAttribute('data-status', status);
  }
  const expected = ['PLACED', 'PREPARING', 'READY', 'COLLECTED'];
  expect(seen).toEqual(expected.slice(order.status === 'AWAITING_ACCEPTANCE' ? 0 : 1));
  const stored = await staffApi.get<{ order: JourneyOrder }>(
    `/stores/${order.store.id}/orders/${order.id}`,
  );
  expect(stored.order.status).toBe('COLLECTED');
}
