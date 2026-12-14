import { expect, test } from '@playwright/test';
import { signIn } from './fixtures';

// The order page is lazy (perf-budget.json lazyPages). Lazy alone made the tap into an order wait for its chunk, 324 ->
// 600 ms on a cheap phone (the 2026-12-09 perf A/B), so the Orders list starts the download early (pageChunks.ts; that
// a loaded page then renders without suspending is src/pageChunks.test.tsx). The dev server serves each page as its own
// module, so its request shows the download starting.
const pageModule = (name: string) => (url: string) =>
  new URL(url).pathname === `/src/pages/${name}.tsx`;

test('the orders list starts the order page download before any tap', async ({ page }) => {
  await signIn(page, 'CUSTOMER');
  const requested = page.waitForRequest((req) => pageModule('Order')(req.url()), {
    timeout: 15_000,
  });
  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: 'Your orders' })).toBeVisible();
  await requested;
  await expect(page).toHaveURL(/\/orders$/);
});
