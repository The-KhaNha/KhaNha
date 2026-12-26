// Signing out leaves nothing of the customer's on the device: their orders are behind sign-in again.
import { expect, test } from '@playwright/test';
import { openSession } from './support';

test('signing out clears the customer’s data', async ({ browser }) => {
  const problems: string[] = [];
  const { context, page, api } = await openSession(browser, 'CUSTOMER', problems);
  await page.goto('/orders');
  const { orders } = await api.get<{ orders: { id: string }[] }>('/orders');
  await page.goto('/profile');
  await page.getByTestId('journey-sign-out').click();
  await expect(page.getByTestId('journey-sign-out')).toBeHidden();

  const answered: string[] = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/orders') && r.ok()) answered.push(r.url());
  });
  await page.goto('/orders');
  await expect(page).toHaveURL(/\/login/);
  expect(answered, 'orders answered after sign-out').toEqual([]);
  const stored = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  expect(
    orders.filter((o) => stored.includes(o.id)),
    'order ids left in storage',
  ).toEqual([]);
  expect(problems, 'CSP violations and page errors').toEqual([]);
  await context.close();
});
