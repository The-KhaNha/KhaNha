// After an order is collected: the customer's inbox holds its updates, and a problem they report reaches the manager in
// Manage. One paid order serves both.
import { expect, test } from '@playwright/test';
import { orderAndPay, storeClears, storeCollects } from './orders';
import { STORE_SLUG, openSession, sendRetrying, storeId } from './support';

interface Complaint {
  id: string;
  status: string;
}

test('the inbox shows the order, and a complaint about it reaches the manager', async ({
  browser,
}) => {
  const problems: string[] = [];
  const customer = await openSession(browser, 'CUSTOMER', problems);
  const staff = await openSession(browser, 'STAFF', problems);
  const manager = await openSession(browser, 'MANAGER', problems);
  const store = await storeId(staff.api);
  const { page, api } = customer;
  let orderId = '';
  let complaint: Complaint | undefined;
  try {
    await orderAndPay(page, api, (id) => (orderId = id));
    await storeCollects(staff.api, store, orderId);

    await test.step('the notifications inbox', async () => {
      // The worker writes the rows, a little behind the order.
      await expect
        .poll(
          async () => {
            const { notifications } = await api.get<{ notifications: { path: string }[] }>(
              '/me/notifications',
            );
            return notifications.some((n) => n.path === `/orders/${orderId}`);
          },
          { message: 'no notification about the order', timeout: 90_000 },
        )
        .toBe(true);
      await page.goto('/notifications');
      await expect(page.locator(`a[href="/orders/${orderId}"]`).first()).toBeVisible();
    });

    await test.step('the customer reports a problem', async () => {
      await page.goto(`/orders/${orderId}`);
      await page.getByTestId('journey-report-problem').click();
      await page.locator('[role="dialog"] textarea').fill('Staging journey test complaint.');
      const sent = page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' &&
          new URL(r.url()).pathname === `/api/orders/${orderId}/complaints`,
      );
      await page.locator('[role="dialog"] form button[type="submit"]').click();
      const response = await sent;
      expect(response.status()).toBe(201);
      complaint = ((await response.json()) as { complaint: Complaint }).complaint;
    });

    await test.step('the manager sees it', async () => {
      // A customer with many upheld complaints goes straight to an admin, and no store sees it.
      if (complaint!.status !== 'OPEN') return;
      const { complaints } = await manager.api.get<{ complaints: Complaint[] }>(
        `/stores/${store}/complaints?status=open`,
      );
      expect(complaints.map((c) => c.id)).toContain(complaint!.id);
      await manager.page.goto(`/staff/${STORE_SLUG}/manage/complaints`);
      await expect(
        manager.page.locator(
          `[data-testid="journey-complaint"][data-complaint-id="${complaint!.id}"]`,
        ),
      ).toBeVisible();
    });

    expect(problems, 'CSP violations and page errors').toEqual([]);
  } finally {
    // Neither cleanup throws, so each runs whatever the other did.
    // Answered, so test complaints do not pile up or escalate. DECLINED: an upheld one counts against the customer.
    if (complaint?.status === 'OPEN') {
      const { status } = await sendRetrying(
        manager.api,
        'POST',
        `/stores/${store}/complaints/${complaint.id}/decide`,
        { decision: 'DECLINED', note: 'Staging journey test.' },
      );
      // Soft: fails the run without replacing the failure that may have brought us here.
      expect.soft(status, `test complaint ${complaint.id} is still open`).toBe(200);
    }
    if (orderId) await storeClears(staff.api, store, orderId);
    await Promise.allSettled([customer, staff, manager].map((s) => s.context.close()));
  }
});
