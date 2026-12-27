// A pre-order: ordered and paid for a later pickup, held in the board's pre-order lane, then cancelled free before its
// cutoff. Where no dish is on an open pre-order, the manager makes a one-off for this run and ends it afterwards. It
// changes what the menu sells, so it runs after the other shards (the workflow's `store` job).
import { expect, test } from '@playwright/test';
import { boardSearch, customerCancels, orderAndPay, readOrder, storeClears } from './orders';
import {
  STORE_SLUG,
  notCleaned,
  openSession,
  sendRetrying,
  skipped,
  storeId,
  type Api,
} from './support';

interface MenuDish {
  id: string;
  isAvailable: boolean;
  preorder: { state: string }[] | null;
}

/**
 * Marks the pre-orders these journeys make, so cleanup finds them by name: one per run (an attempt's lost create
 * answer is still found), in a pattern no manager types, so a window someone named "Journey test" is never ended.
 */
const WINDOW_NAME = `Journey test · run ${process.env.GITHUB_RUN_ID ?? 'local'}`;
const JOURNEY_WINDOW = /^Journey test · run (\d+|local)$/;

/**
 * Ends every journey pre-order still live: this attempt's, one whose create answer was lost, and one an earlier attempt
 * could not end.
 */
async function endJourneyPreorders(manager: Api, store: string) {
  const path = `/stores/${store}/order-windows`;
  const list = await sendRetrying(manager, 'GET', path);
  const windows = (list.body as { orderWindows?: { id: string; name: string }[] } | null)
    ?.orderWindows;
  if (!windows) return notCleaned(`pre-orders: listing them answered ${list.status}`);
  for (const { id } of windows.filter((w) => JOURNEY_WINDOW.test(w.name))) {
    const { status } = await sendRetrying(manager, 'DELETE', `${path}/${id}`);
    if (status < 200 || status >= 300) notCleaned(`pre-order ${id}: ending it answered ${status}`);
  }
}

/** A one-off pre-order for one dish, pickup the day after tomorrow (IST): it takes orders from the moment it is saved. */
async function openPreorder(manager: Api, store: string, menuItemId: string) {
  const ist = new Date(Date.now() + (48 + 5.5) * 60 * 60 * 1000);
  await manager.post(`/stores/${store}/order-windows`, {
    name: WINDOW_NAME,
    repeatWeekdays: [],
    onceOn: ist.toISOString().slice(0, 10),
    opensDaysBefore: 0,
    opensAt: null,
    cutoffDaysBefore: 0,
    cutoffAt: '10:00',
    pickupFrom: '12:00',
    pickupUntil: '13:00',
    maxOrders: null,
    allowModifiers: true,
    allowNotes: false,
    items: [{ menuItemId, maxQty: null, fixedOptionIds: [] }],
  });
}

test('a pre-order waits in the board’s pre-order lane', async ({ browser }) => {
  const problems: string[] = [];
  const staff = await openSession(browser, 'STAFF', problems);
  const store = await storeId(staff.api);
  const { features } = await staff.api.get<{ features: Record<string, boolean> }>(
    `/stores/${store}/features`,
  );
  if (!features.order_windows) {
    await staff.context.close();
    return skipped('order_windows is off for this store');
  }
  const manager = await openSession(browser, 'MANAGER', problems);
  const customer = await openSession(browser, 'CUSTOMER', problems);
  let orderId = '';
  try {
    const menu = await manager.api.get<{ categories: { items: MenuDish[] }[] }>(
      `/stores/${STORE_SLUG}/menu`,
    );
    const dishes = menu.categories.flatMap((c) => c.items).filter((i) => i.isAvailable);
    if (!dishes.some((d) => d.preorder?.some((run) => run.state === 'OPEN'))) {
      const dish = dishes.filter((d) => !d.preorder).at(-1);
      expect(dish, 'no dish is available to pre-order').toBeTruthy();
      await openPreorder(manager.api, store, dish!.id);
    }

    await orderAndPay(customer.page, customer.api, (id) => (orderId = id), 'journey-add-preorder');
    const order = await readOrder(customer.api, orderId);
    expect(order.preorder, 'the order is not a pre-order').toBeTruthy();

    await staff.page.locator(`a[href="/staff/${STORE_SLUG}"]`).first().click();
    // A search that finds a ticket in the lane opens it.
    await staff.page.locator('input[type="search"]').fill(boardSearch(order));
    await expect(
      staff.page.getByTestId('journey-preorder-lane').locator(`[data-order-id="${orderId}"]`),
    ).toBeVisible({ timeout: 60_000 });

    // Free until the cutoff, whatever the store's policy: nothing is left to cook.
    await customerCancels(customer.page, customer.api, orderId);
    expect(problems, 'CSP violations and page errors').toEqual([]);
  } finally {
    // Neither cleanup throws, so each runs whatever the other did.
    if (orderId) await storeClears(staff.api, store, orderId);
    await endJourneyPreorders(manager.api, store);
    await Promise.allSettled([customer, staff, manager].map((s) => s.context.close()));
  }
});
