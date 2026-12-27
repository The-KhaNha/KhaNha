// A customer pays and cancels inside the café's cancel window: the order is CANCELLED and the money is on its way back.
import { expect, test } from '@playwright/test';
import { customerCancels, orderAndPay, readOrder, storeClears } from './orders';
import { openSession, skipped, storeId } from './support';

test('a customer cancels a paid order and is refunded', async ({ browser }) => {
  const problems: string[] = [];
  const customer = await openSession(browser, 'CUSTOMER', problems);
  const staff = await openSession(browser, 'STAFF', problems);
  const store = await storeId(staff.api);
  let orderId = '';
  try {
    await orderAndPay(customer.page, customer.api, (id) => (orderId = id));
    // The server says whether this order may be cancelled (flag, policy, stage): nothing else is read for it.
    if (!(await readOrder(customer.api, orderId)).cancel)
      return skipped('cancellation is off for this order at this store');
    await customerCancels(customer.page, customer.api, orderId);
    expect(problems, 'CSP violations and page errors').toEqual([]);
  } finally {
    if (orderId) await storeClears(staff.api, store, orderId);
    await customer.context.close();
    await staff.context.close();
  }
});
