// A whole order, by two people: the customer orders and pays, the store's staff take it to collected, the customer sees
// that. Outcomes are read from the API (status codes and JSON), never from text on screen.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { payWithRazorpayTestMode } from './razorpay';
import { STORE_SLUG, apiReader, signIn, watchContext } from './support';

interface JourneyOrder {
  id: string;
  status: string;
  orderNumber: number;
  store: { id: string };
  pickup?: { token: string; code: string | null } | null;
}

/** The sheet of an item with choices: take the first ones allowed in each required group, then add. */
async function chooseInSheet(page: Page) {
  const add = page.getByTestId('journey-sheet-add');
  // An item without choices is added straight from its card: no sheet appears.
  const opened = await add.waitFor({ timeout: 3000 }).then(
    () => true,
    () => false,
  );
  if (!opened) return;
  for (const group of await page.locator('fieldset[data-group]').all()) {
    const min = Number(await group.getAttribute('data-min'));
    while ((await group.locator('input:checked').count()) < min)
      await group.locator('input:not(:checked):not(:disabled)').first().check();
  }
  await add.click();
  await expect(add).toBeHidden();
}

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
  const problems: string[] = [];
  const customerContext = await browser.newContext();
  const staffContext = await browser.newContext();
  await watchContext(customerContext, problems);
  await watchContext(staffContext, problems);
  const page = await customerContext.newPage();
  const api = apiReader(page);
  let orderId = '';
  const readOrder = async () =>
    (await api.get<{ order: JourneyOrder }>(`/orders/${orderId}`)).order;

  await test.step('the customer signs in and fills a cart', async () => {
    await page.goto('/login');
    await signIn(page, 'CUSTOMER');
    await page.goto('/');
    await page.locator(`a[href="/s/${STORE_SLUG}"]`).first().click();
    await page.locator(`a[href="/s/${STORE_SLUG}/menu"]`).first().click();
    await page.getByTestId('journey-add-to-cart').first().click();
    await chooseInSheet(page);
    await page.locator('a[href="/cart"]').first().click();
    await page.locator('a[href="/checkout"]').click();
  });

  await test.step('checks out and pays', async () => {
    await expect(page).toHaveURL(/\/checkout/);
    const pay = page.getByTestId('journey-pay');
    await expect(pay, 'Pay stayed off: is the store open, with no quote error?').toBeEnabled();
    const name = page.locator('input[name="customerName"]');
    if ((await name.inputValue()) === '') await name.fill('Journey Test');
    const phone = page.locator('input[type="tel"]');
    if ((await phone.inputValue()) === '') await phone.fill('98765 43210');
    const created = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/checkout',
    );
    await pay.click();
    const response = await created;
    expect(response.status(), 'POST /api/checkout').toBe(201);
    const { order, payment } = (await response.json()) as {
      order: JourneyOrder;
      payment: { session: { mode: string } } | null;
    };
    orderId = order.id;
    expect(payment, 'the checkout opened no payment').not.toBeNull();
    // A redirect session is the fake provider's page (our API's); the other is Razorpay's popup.
    if (payment!.session.mode === 'redirect') {
      await page.locator('form[action$="/pay"] button').click();
    } else {
      await payWithRazorpayTestMode(page);
    }
    await expect(page).toHaveURL(new RegExp(`/orders/${orderId}`), { timeout: 90_000 });
    await expect
      .poll(async () => (await readOrder()).status, { timeout: 90_000 })
      .toMatch(/^(PLACED|AWAITING_ACCEPTANCE)$/);
  });

  await test.step('staff find the order and take it to collected', async () => {
    const order = await readOrder();
    const staff = await staffContext.newPage();
    await staff.goto('/staff');
    await signIn(staff, 'STAFF');
    // Signing in returns to the store switcher: its tile for the store is the board's link.
    await staff.locator(`a[href="/staff/${STORE_SLUG}"]`).first().click();
    // Narrows a busy board to this ticket (cards far down the list are not mounted until scrolled to).
    await staff
      .locator('input[type="search"]')
      .fill(order.pickup?.token ?? String(order.orderNumber));
    const card = staff.locator(`[data-testid="journey-board-order"][data-order-id="${order.id}"]`);
    await expect(card, 'the order never reached the board').toBeVisible({ timeout: 60_000 });

    let status = order.status;
    const seen: string[] = [];
    while (status !== 'COLLECTED' && seen.length < 4) {
      status = await advance(staff, card, order.id, async () => {
        const code = (await readOrder()).pickup?.code;
        expect(code, 'the customer has no pickup code to show').toBeTruthy();
        return code!;
      });
      seen.push(status);
      await expect(card).toHaveAttribute('data-status', status);
    }
    const expected = ['PLACED', 'PREPARING', 'READY', 'COLLECTED'];
    expect(seen).toEqual(expected.slice(order.status === 'AWAITING_ACCEPTANCE' ? 0 : 1));
  });

  await test.step('the customer sees it collected', async () => {
    await page.reload();
    expect((await readOrder()).status).toBe('COLLECTED');
    await expect(page.getByTestId('journey-order-status')).toHaveAttribute(
      'data-status',
      'COLLECTED',
    );
  });

  await test.step('rates it, where ratings are on', async () => {
    // No screen for rating yet, so the API is called as the app's user.
    const { features } = await api.get<{ features: Record<string, boolean> }>('/config');
    if (!features.reviews) {
      test.info().annotations.push({ type: 'skipped-step', description: 'reviews flag is off' });
      return;
    }
    const { status } = await api.post(`/orders/${orderId}/review`, { rating: 5 });
    expect([200, 201]).toContain(status);
  });

  expect(problems, 'CSP violations and page errors').toEqual([]);
  await customerContext.close();
  await staffContext.close();
});
