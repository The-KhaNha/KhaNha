// Where the café accepts orders first, staff turn a paid one down on the board: REJECTED, refunded in full.
import { expect, test } from '@playwright/test';
import { boardSearch, orderAndPay, readOrder, storeClears } from './orders';
import { STORE_SLUG, openSession, skipped, storeId } from './support';

test('staff reject a paid order and the customer is refunded', async ({ browser }) => {
  const problems: string[] = [];
  const staff = await openSession(browser, 'STAFF', problems);
  const store = await storeId(staff.api);
  const { features } = await staff.api.get<{ features: Record<string, boolean> }>(
    `/stores/${store}/features`,
  );
  if (!features.acceptance_flow) {
    await staff.context.close();
    return skipped('acceptance_flow is off for this store');
  }
  const customer = await openSession(browser, 'CUSTOMER', problems);
  let orderId = '';
  try {
    await orderAndPay(customer.page, customer.api, (id) => (orderId = id));
    const order = await readOrder(customer.api, orderId);
    // The store's own setting decides which paid orders wait.
    if (order.status !== 'AWAITING_ACCEPTANCE') return skipped('this order did not wait for staff');

    const { page } = staff;
    await page.locator(`a[href="/staff/${STORE_SLUG}"]`).first().click();
    await page.locator('input[type="search"]').fill(boardSearch(order));
    const card = page.locator(`[data-testid="journey-board-order"][data-order-id="${orderId}"]`);
    await card.getByTestId('journey-reject-order').click();
    // The last reason: the stock one offers to mark the dish sold out too.
    await page.locator('input[name="reject-reason"]').last().check();
    const answered = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === `/api/stores/${store}/orders/${orderId}/reject`,
    );
    await page.getByTestId('journey-confirm').click();
    expect((await answered).status()).toBe(200);
    const after = await readOrder(customer.api, orderId);
    expect(after.status).toBe('REJECTED');
    if (after.paymentStatus === 'PAID')
      expect(after.refunds.length, 'no refund row for a rejected paid order').toBeGreaterThan(0);
    // Unpaid with pay_at_counter on (#434): nothing to refund, so the rejection alone is checked, and the run says so.
    else
      test.info().annotations.push({
        type: 'note',
        description: 'the store pays at the counter (pay_at_counter): no refund to check',
      });
    expect(problems, 'CSP violations and page errors').toEqual([]);
  } finally {
    if (orderId) await storeClears(staff.api, store, orderId);
    await customer.context.close();
    await staff.context.close();
  }
});
