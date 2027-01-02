import { expect, test } from '@playwright/test';
import { config, menu, mockApi, seedCart, signIn, store, summary } from './fixtures';

test.beforeEach(async ({ page }) => mockApi(page));

test('a cart from one store is replaced by an add from another, after a confirmation', async ({
  page,
}) => {
  const bistro = { ...store, id: 's2', slug: 'bistro', name: 'Bistro' };
  const bistroMenu = { ...menu, store: bistro };
  await page.route('**/api/stores/bistro', (route) => route.fulfill({ json: { store: bistro } }));
  await page.route('**/api/stores/bistro/menu', (route) => route.fulfill({ json: bistroMenu }));
  await seedCart(page); // a cart at Campus Cafe
  await page.goto('/s/bistro/menu');
  await page
    .getByRole('button', { name: /^Add .+ to cart$/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Replace with Bistro' }).click();
  // Read in place: a reload would run seedCart again.
  const saved = await page.evaluate(() => localStorage.getItem('khanha_cart'));
  expect(saved).toContain('"storeName":"Bistro"');
  expect(saved).not.toContain('Campus Cafe');
});

test('staff of one store never reach, or ask for, the orders of another', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await signIn(page, 'STAFF'); // a member of Campus Cafe only
  await page.goto('/staff/bistro');
  await expect(page).not.toHaveURL(/\/staff/);
  expect(asked.filter((p) => p.startsWith('/api/') && p.includes('/orders'))).toEqual([]);
});

test('search narrows the home page with no request, and still does offline', async ({ page }) => {
  const names = ['Café Nila', 'Bistro', 'Canteen', 'Dosa Corner', 'Juice Bar', 'Roll House'];
  const stores = names.map((name, i) => summary({ ...store, id: `s${i}`, slug: `s${i}`, name }));
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { ...config, features: { ...config.features, discovery: true } } }),
  );
  await page.route('**/api/stores', (route) => route.fulfill({ json: { stores } }));
  await page.goto('/');
  const box = page.getByRole('searchbox', { name: 'Search restaurants' });
  await expect(box).toBeVisible();
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) asked.push(r.url());
  });
  await box.pressSequentially('cafe nila');
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Café Nila']);
  expect(asked).toEqual([]);
  // A routed request is fulfilled even when offline, so the mocks above would hide one.
  await page.route('**/api/**', (route) => route.abort());
  await page.context().setOffline(true);
  await box.fill('dosa');
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Dosa Corner']);
  expect(asked).toEqual([]);
});
