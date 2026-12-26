// A pre-order: ordered and paid for a later pickup, held in the board's pre-order lane, then cancelled free before its
// cutoff. Where no dish is on an open pre-order, the manager makes a one-off for this run and ends it afterwards. It
// changes what the menu sells, so it runs after the other shards (the workflow's `store` job).
import { expect, test } from '@playwright/test';
import { boardSearch, customerCancels, orderAndPay, readOrder, storeClears } from './orders';
import { STORE_SLUG, openSession, skipped, storeId, type Api } from './support';

interface MenuDish {
  id: string;
  isAvailable: boolean;
  preorder: { state: string }[] | null;
}

/** A one-off pre-order for one dish, pickup the day after tomorrow (IST): it takes orders from the moment it is saved. */
async function openPreorder(manager: Api, store: string, menuItemId: string) {
  const ist = new Date(Date.now() + (48 + 5.5) * 60 * 60 * 1000);
  const { body } = await manager.post<{ orderWindow: { id: string } }>(
    `/stores/${store}/order-windows`,
    {
      name: 'Journey test',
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
    },
  );
  return body.orderWindow.id;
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
  let windowId = '';
  try {
    const menu = await manager.api.get<{ categories: { items: MenuDish[] }[] }>(
      `/stores/${STORE_SLUG}/menu`,
    );
    const dishes = menu.categories.flatMap((c) => c.items).filter((i) => i.isAvailable);
    if (!dishes.some((d) => d.preorder?.some((run) => run.state === 'OPEN'))) {
      const dish = dishes.filter((d) => !d.preorder).at(-1);
      expect(dish, 'no dish is available to pre-order').toBeTruthy();
      windowId = await openPreorder(manager.api, store, dish!.id);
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
    if (orderId) await storeClears(staff.api, store, orderId);
    if (windowId) await manager.api.delete(`/stores/${store}/order-windows/${windowId}`);
    await customer.context.close();
    await staff.context.close();
    await manager.context.close();
  }
});
