// The order steps the journeys share: a customer's cart and payment through the screens, the store's moves and cleanup
// through the API. Every order is found by its own id: the accounts are shared by runs on other shards.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { payWithRazorpayTestMode } from './razorpay';
import { STORE_SLUG, notCleaned, sendRetrying, type Api } from './support';

export interface JourneyOrder {
  id: string;
  status: string;
  /** PENDING while unpaid: with staging's pay_at_counter flag on (#434) a placed order is paid at the counter. */
  paymentStatus: 'PENDING' | 'PAID';
  orderNumber: number;
  store: { id: string };
  preorder: { runId: string } | null;
  refunds: { amountPaise: number }[];
  cancel?: { refundPaise: number } | null;
  pickup?: { token: string; code: string | null } | null;
}

export const readOrder = async (api: Api, orderId: string) =>
  (await api.get<{ order: JourneyOrder }>(`/orders/${orderId}`)).order;

/** What staff type into the board's search to narrow it to this ticket. */
export const boardSearch = (order: JourneyOrder) =>
  order.pickup?.token ?? String(order.orderNumber);

/**
 * The menu mounts a category's cards only as it nears the screen (LazyGroup), so a dish further down is not in the page
 * at all until someone scrolls: scroll until `target` is there, or every category has mounted.
 */
async function scrollUntilMounted(page: Page, target: Locator) {
  // The first categories mount at once: wait for any card, so a menu still loading is not read as one fully mounted.
  await page
    .getByTestId(/^journey-add-/)
    .first()
    .waitFor();
  while ((await target.count()) === 0) {
    if ((await page.locator('[data-lazy-group="waiting"]').count()) === 0) return;
    await page.evaluate(() => window.scrollBy(0, window.innerHeight));
    await page.waitForTimeout(200);
  }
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

/**
 * The signed-in customer adds the first dish `addHook` marks, checks out and pays (or, with pay_at_counter on, places it
 * unpaid); answers the new order's id once the server has it placed. `onCreated` gets the id as soon as it exists, so a later failure can still clean the order up.
 */
export async function orderAndPay(
  page: Page,
  api: Api,
  onCreated: (orderId: string) => void,
  addHook: 'journey-add-to-cart' | 'journey-add-preorder' = 'journey-add-to-cart',
): Promise<string> {
  await page.goto('/');
  await page.locator(`a[href="/s/${STORE_SLUG}"]`).first().click();
  await page.locator(`a[href="/s/${STORE_SLUG}/menu"]`).first().click();
  await scrollUntilMounted(page, page.getByTestId(addHook));
  await page.getByTestId(addHook).first().click();
  await chooseInSheet(page);
  await page.locator('a[href="/cart"]').first().click();
  await page.locator('a[href="/checkout"]').click();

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
  onCreated(order.id);
  // No payment: the staging-only pay_at_counter flag (#434) placed the order unpaid, to be paid at the counter.
  // A redirect session is the fake provider's page (our API's); the other is Razorpay's popup.
  if (payment?.session.mode === 'redirect') {
    await page.locator('form[action$="/pay"] button').click();
  } else if (payment) {
    await payWithRazorpayTestMode(page);
  }
  await expect(page).toHaveURL(new RegExp(`/orders/${order.id}`), { timeout: 90_000 });
  await expect
    .poll(async () => (await readOrder(api, order.id)).status, { timeout: 90_000 })
    .toMatch(/^(PLACED|AWAITING_ACCEPTANCE)$/);
  return order.id;
}

const storeOrder = async (staff: Api, storeId: string, orderId: string) =>
  (await staff.get<{ order: JourneyOrder }>(`/stores/${storeId}/orders/${orderId}`)).order;

/** The store's moves, through the API, until the order is collected. */
export async function storeCollects(staff: Api, storeId: string, orderId: string) {
  const next: Record<string, [string, unknown?]> = {
    AWAITING_ACCEPTANCE: ['accept'],
    PLACED: ['start'],
    PREPARING: ['ready'],
    READY: ['collect', { method: 'MANUAL' }],
  };
  let { status } = await storeOrder(staff, storeId, orderId);
  while (next[status]) {
    const [command, body] = next[status]!;
    const answer = await staff.post<{ order: JourneyOrder }>(
      `/stores/${storeId}/orders/${orderId}/${command}`,
      body,
    );
    status = answer.body.order.status;
  }
  expect(status).toBe('COLLECTED');
}

/**
 * Cleanup: takes an order a journey left on the board off it, refunded (a READY one can only be handed over). Never
 * fails a run of its own, but reports an order it could not take off; an unpaid checkout lapses by itself.
 */
export async function storeClears(staff: Api, storeId: string, orderId: string) {
  const path = `/stores/${storeId}/orders/${orderId}`;
  const moves: Record<string, [string, unknown]> = {
    AWAITING_ACCEPTANCE: ['reject', { reason: 'OTHER' }],
    PLACED: ['cancel', { reason: 'OTHER' }],
    PREPARING: ['cancel', { reason: 'OTHER' }],
    READY: ['collect', { method: 'MANUAL' }],
  };
  const read = async () => {
    const answer = await sendRetrying(staff, 'GET', path);
    const status = (answer.body as { order?: JourneyOrder } | null)?.order?.status;
    return { code: answer.status, status };
  };
  const before = await read();
  // The store is never shown an order that was not paid.
  if (before.code === 404) return;
  if (!before.status) return notCleaned(`order ${orderId}: reading it answered ${before.code}`);
  const move = moves[before.status];
  if (!move) return;
  const moved = await sendRetrying(staff, 'POST', `${path}/${move[0]}`, move[1]);
  if (moved.status >= 200 && moved.status < 300) return;
  // A move whose answer was lost may still have happened.
  const after = await read();
  if (!after.status || moves[after.status])
    notCleaned(`order ${orderId} (${before.status}): ${move[0]} answered ${moved.status}`);
}

/** The customer cancels on their order's page; the server must answer CANCELLED, with a refund where one is due. */
export async function customerCancels(page: Page, api: Api, orderId: string) {
  await page.reload();
  const before = await readOrder(api, orderId);
  if (before.paymentStatus !== 'PAID')
    test.info().annotations.push({
      type: 'note',
      description:
        'the store pays at the counter (pay_at_counter): a cancel with nothing to refund',
    });
  const answered = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new URL(r.url()).pathname === `/api/orders/${orderId}/cancel`,
  );
  await page.getByTestId('journey-cancel-order').click();
  await page.getByTestId('journey-confirm').click();
  expect((await answered).status()).toBe(200);
  const after = await readOrder(api, orderId);
  expect(after.status).toBe('CANCELLED');
  if (before.cancel && before.cancel.refundPaise > 0)
    expect(after.refunds.length, 'no refund row for a paid order').toBeGreaterThan(0);
  await expect(page.getByTestId('journey-order-status')).toHaveAttribute(
    'data-status',
    'CANCELLED',
  );
}
